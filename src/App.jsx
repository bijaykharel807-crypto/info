/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import {
  Bold,
  ChevronDown,
  FilePlus2,
  FileText,
  Italic,
  List,
  ListOrdered,
  Lock,
  Menu,
  Redo2,
  RemoveFormatting,
  Save,
  Search,
  Share2,
  Trash2,
  Underline,
  Undo2,
  Upload,
  UserCheck,
  Users,
  X,
} from 'lucide-react';

const ACTIVE_USER_STORAGE_KEY = 'folio.activeUserId';
const ACTIVE_DOC_STORAGE_KEY = 'folio.activeDocId';
const SUPPORTED_EXTENSIONS = ['.txt', '.md', '.html'];
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const MAX_TITLE_LENGTH = 200;

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      message: error instanceof Error ? error.message : 'An unexpected error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
          <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <h1 className="text-lg font-semibold text-slate-900">Something went wrong</h1>
            <p className="text-sm text-slate-600 leading-relaxed break-words">
              {this.state.message || 'The workspace encountered an unexpected error.'}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
            >
              Reload workspace
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

async function apiRequest(url, options = {}) {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status}).`);
  }
  return data;
}

function getMillisFromTimestamp(ts) {
  if (!ts) return Date.now();
  const parsed = Date.parse(String(ts));
  return Number.isNaN(parsed) ? Date.now() : parsed;
}

function formatRelativeTime(ts) {
  const diffMs = Date.now() - getMillisFromTimestamp(ts);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(getMillisFromTimestamp(ts)).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function getPlainTextStats(html) {
  if (typeof document === 'undefined') {
    return { words: 0, chars: 0, preview: '' };
  }
  const el = document.createElement('div');
  el.innerHTML = html || '';
  const text = (el.textContent || el.innerText || '').replace(/\s+/g, ' ').trim();
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  const preview = text.length > 90 ? `${text.slice(0, 90)}…` : text;
  return { words, chars: text.length, preview };
}

function getUserRoleForDoc(docRecord, activeUser) {
  if (!docRecord || !activeUser) return null;
  if (docRecord.ownerId === activeUser.id) return 'owner';
  const share = Array.isArray(docRecord.shares)
    ? docRecord.shares.find((s) => s.userId === activeUser.id)
    : null;
  return share?.role || null;
}

function getFileExtension(fileName) {
  const dot = fileName.lastIndexOf('.');
  return dot >= 0 ? fileName.slice(dot).toLowerCase() : '';
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function normalizeTitle(rawTitle) {
  const cleaned = String(rawTitle || '').trim().slice(0, MAX_TITLE_LENGTH);
  return cleaned || 'Untitled Document';
}

function DocumentWorkspace() {
  const [users, setUsers] = useState([]);
  const [activeUserId, setActiveUserId] = useState(() => {
    return localStorage.getItem(ACTIVE_USER_STORAGE_KEY) || '';
  });
  const [loadingUsers, setLoadingUsers] = useState(true);

  const [documents, setDocuments] = useState([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [activeDocId, setActiveDocId] = useState(() => {
    return localStorage.getItem(ACTIVE_DOC_STORAGE_KEY) || null;
  });

  const [errorBanner, setErrorBanner] = useState(null);
  const [filter, setFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  // Draft editing state
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('<p></p>');
  const [isDirty, setIsDirty] = useState(false);
  const [saveState, setSaveState] = useState('idle');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [, setToolbarTick] = useState(0);

  // Upload modal state
  const [uploadOpen, setUploadOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadMode, setUploadMode] = useState('create');
  const [uploadError, setUploadError] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Share modal state
  const [shareOpen, setShareOpen] = useState(false);
  const [shareEmail, setShareEmail] = useState('');
  const [shareRole, setShareRole] = useState('viewer');
  const [shareError, setShareError] = useState(null);
  const [shareBusy, setShareBusy] = useState(false);

  const loadedDocIdRef = useRef(null);
  const lastAppliedContentRef = useRef('');
  const isDirtyRef = useRef(false);
  const autosaveTimerRef = useRef(null);
  const fileInputRef = useRef(null);
  const accountMenuRef = useRef(null);

  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  // Close account switcher dropdown on outside click
  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (e) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target)) {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [accountMenuOpen]);

  // Load workspace users
  useEffect(() => {
    let active = true;
    setLoadingUsers(true);
    apiRequest('/api/users')
      .then((data) => {
        if (!active) return;
        const list = Array.isArray(data.users) ? data.users : [];
        setUsers(list);
        setActiveUserId((prev) => {
          if (prev && list.some((u) => u.id === prev)) return prev;
          return list[0]?.id || '';
        });
      })
      .catch((err) => {
        if (!active) return;
        setErrorBanner(err instanceof Error ? err.message : 'Unable to load workspace accounts.');
      })
      .finally(() => {
        if (active) setLoadingUsers(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (activeUserId) {
      localStorage.setItem(ACTIVE_USER_STORAGE_KEY, activeUserId);
    }
  }, [activeUserId]);

  const activeUser = useMemo(
    () => users.find((u) => u.id === activeUserId) || null,
    [users, activeUserId],
  );

  const fetchDocuments = useCallback(
    async ({ silent = false } = {}) => {
      if (!activeUserId) return;
      if (!silent) {
        setLoadingDocs(true);
      }
      try {
        const data = await apiRequest(`/api/documents?userId=${encodeURIComponent(activeUserId)}`);
        const list = Array.isArray(data.documents) ? data.documents : [];
        setDocuments(list);
        setErrorBanner(null);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Unable to load documents.');
      } finally {
        if (!silent) {
          setLoadingDocs(false);
        }
      }
    },
    [activeUserId],
  );

  useEffect(() => {
    if (!activeUserId) return;
    loadedDocIdRef.current = null;
    void fetchDocuments();
  }, [activeUserId, fetchDocuments]);

  // Keep activeDocId pointing to a valid document
  useEffect(() => {
    if (!activeUserId) return;
    if (documents.length === 0) {
      setActiveDocId(null);
      return;
    }
    setActiveDocId((prevId) => {
      if (prevId && documents.some((d) => d.id === prevId)) return prevId;
      const stored = localStorage.getItem(ACTIVE_DOC_STORAGE_KEY);
      if (stored && documents.some((d) => d.id === stored)) return stored;
      return documents[0].id;
    });
  }, [documents, activeUserId]);

  useEffect(() => {
    if (activeDocId) {
      localStorage.setItem(ACTIVE_DOC_STORAGE_KEY, activeDocId);
    } else {
      localStorage.removeItem(ACTIVE_DOC_STORAGE_KEY);
    }
  }, [activeDocId]);

  const activeDoc = useMemo(
    () => documents.find((d) => d.id === activeDocId) || null,
    [documents, activeDocId],
  );

  const activePermission = useMemo(() => {
    return getUserRoleForDoc(activeDoc, activeUser);
  }, [activeDoc, activeUser]);

  const canEditActiveDoc = activePermission === 'owner' || activePermission === 'editor';
  const isOwnerOfActiveDoc = activePermission === 'owner';

  // TipTap Editor Instance
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      Placeholder.configure({
        placeholder:
          'Start writing your document, or format headings and lists using the toolbar above...',
      }),
    ],
    content: '<p></p>',
    editable: canEditActiveDoc,
    editorProps: {
      attributes: {
        class: 'doc-editor font-prose focus:outline-none text-slate-800 min-h-[420px]',
        'aria-label': 'Document body',
      },
    },
    onUpdate: ({ editor: ed }) => {
      const html = ed.getHTML();
      lastAppliedContentRef.current = html;
      setDraftContent(html);
      setIsDirty(true);
      setSaveState('idle');
      setToolbarTick((t) => t + 1);
    },
    onSelectionUpdate: () => {
      setToolbarTick((t) => t + 1);
    },
    onTransaction: () => {
      setToolbarTick((t) => t + 1);
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(canEditActiveDoc);
  }, [editor, canEditActiveDoc]);

  useEffect(() => {
    if (!editor) return;
    if (!activeDoc) {
      loadedDocIdRef.current = null;
      lastAppliedContentRef.current = '<p></p>';
      setDraftTitle('');
      setDraftContent('<p></p>');
      setIsDirty(false);
      editor.commands.setContent('<p></p>', { emitUpdate: false });
      return;
    }

    const isSwitching = loadedDocIdRef.current !== activeDoc.id;
    const remoteChanged =
      !isDirtyRef.current && (activeDoc.content || '<p></p>') !== lastAppliedContentRef.current;

    if (isSwitching || remoteChanged) {
      loadedDocIdRef.current = activeDoc.id;
      const nextContent = activeDoc.content || '<p></p>';
      lastAppliedContentRef.current = nextContent;
      setDraftTitle(activeDoc.title || '');
      setDraftContent(nextContent);
      if (isSwitching) {
        setIsDirty(false);
        setSaveState('idle');
        setConfirmDeleteId(null);
      }
      editor.commands.setContent(nextContent, { emitUpdate: false });
    }
  }, [activeDoc, editor]);

  const editorStats = useMemo(() => {
    const stats = getPlainTextStats(draftContent);
    return { words: stats.words, chars: stats.chars };
  }, [draftContent]);

  const persistDocument = useCallback(
    async (docId, titleToSave, contentToSave) => {
      if (!activeUserId) return;
      setSaveState('saving');
      setErrorBanner(null);
      try {
        const cleanTitle = normalizeTitle(titleToSave);
        const { document: updated } = await apiRequest(
          `/api/documents/${encodeURIComponent(docId)}`,
          {
            method: 'PATCH',
            body: JSON.stringify({
              userId: activeUserId,
              title: cleanTitle,
              content: contentToSave,
            }),
          },
        );

        if (updated) {
          setDocuments((prev) =>
            prev
              .map((item) => (item.id === docId ? updated : item))
              .sort(
                (a, b) =>
                  getMillisFromTimestamp(b.updatedAt) - getMillisFromTimestamp(a.updatedAt),
              ),
          );
        }
        setIsDirty(false);
        setSaveState('saved');
      } catch (err) {
        setSaveState('error');
        setErrorBanner(err instanceof Error ? err.message : 'Unable to save document.');
      }
    },
    [activeUserId],
  );

  // Debounced autosave (1.2s)
  useEffect(() => {
    if (!isDirty || !activeDoc || !canEditActiveDoc) return;
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    const targetId = activeDoc.id;
    const titleSnap = draftTitle;
    const contentSnap = draftContent;

    autosaveTimerRef.current = window.setTimeout(() => {
      void persistDocument(targetId, titleSnap, contentSnap);
    }, 1200);

    return () => {
      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
      }
    };
  }, [isDirty, activeDoc, canEditActiveDoc, draftTitle, draftContent, persistDocument]);

  const handleManualSave = useCallback(async () => {
    if (!activeDoc || !canEditActiveDoc) return;
    if (autosaveTimerRef.current) {
      window.clearTimeout(autosaveTimerRef.current);
    }
    const html = editor ? editor.getHTML() : draftContent;
    await persistDocument(activeDoc.id, draftTitle, html);
  }, [activeDoc, canEditActiveDoc, draftContent, draftTitle, editor, persistDocument]);

  // Keyboard shortcut Cmd/Ctrl + S
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        void handleManualSave();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleManualSave]);

  const handleSwitchUser = async (nextUserId) => {
    setAccountMenuOpen(false);
    if (!nextUserId || nextUserId === activeUserId) return;
    if (isDirty && activeDoc && canEditActiveDoc) {
      await persistDocument(activeDoc.id, draftTitle, draftContent);
    }
    setActiveUserId(nextUserId);
    setConfirmDeleteId(null);
    setFilter('all');
  };

  const handleSelectDocument = async (docId) => {
    if (docId === activeDocId) {
      setMobileSidebarOpen(false);
      return;
    }
    if (isDirty && activeDoc && canEditActiveDoc) {
      await persistDocument(activeDoc.id, draftTitle, draftContent);
    }
    setActiveDocId(docId);
    setMobileSidebarOpen(false);
  };

  const handleCreateDocument = async (sample = false) => {
    if (!activeUserId) return;
    if (isDirty && activeDoc && canEditActiveDoc) {
      await persistDocument(activeDoc.id, draftTitle, draftContent);
    }
    setErrorBanner(null);

    const sampleContent =
      '<h1>Project Architecture & Release Notes</h1>' +
      '<p>Use this workspace to draft structured notes with <strong>TipTap</strong> rich-text formatting and persistent file-backed storage.</p>' +
      '<h2>Key Capabilities</h2>' +
      '<ul><li><strong>Rich Formatting:</strong> Headings, bold, italic, underline, quotes, and lists.</li><li><strong>File Import:</strong> Convert <em>.txt</em>, <em>.md</em>, or <em>.html</em> files into editable documents.</li><li><strong>Sharing:</strong> Grant Viewer or Editor access to workspace teammates by email.</li></ul>';

    try {
      const { document: created } = await apiRequest('/api/documents', {
        method: 'POST',
        body: JSON.stringify({
          userId: activeUserId,
          title: sample ? 'Project Architecture & Release Notes' : 'Untitled Document',
          content: sample ? sampleContent : '<p></p>',
        }),
      });
      if (created) {
        setDocuments((prev) => [created, ...prev.filter((d) => d.id !== created.id)]);
        loadedDocIdRef.current = null;
        setActiveDocId(created.id);
        setFilter('all');
        setMobileSidebarOpen(false);
        window.setTimeout(() => {
          editor?.commands.focus('end');
        }, 60);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to create document.');
    }
  };

  const handleDeleteDocument = async (docId) => {
    if (!activeUserId) return;
    setErrorBanner(null);
    try {
      await apiRequest(
        `/api/documents/${encodeURIComponent(docId)}?userId=${encodeURIComponent(activeUserId)}`,
        { method: 'DELETE' },
      );
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      if (activeDocId === docId) {
        loadedDocIdRef.current = null;
        setActiveDocId(null);
      }
      setConfirmDeleteId(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to delete document.');
    }
  };

  const handleTitleChange = (nextTitle) => {
    if (!canEditActiveDoc) return;
    setDraftTitle(nextTitle.slice(0, MAX_TITLE_LENGTH));
    setIsDirty(true);
    setSaveState('idle');
  };

  const currentBlockValue = useMemo(() => {
    if (!editor) return 'p';
    if (editor.isActive('heading', { level: 1 })) return 'h1';
    if (editor.isActive('heading', { level: 2 })) return 'h2';
    if (editor.isActive('heading', { level: 3 })) return 'h3';
    if (editor.isActive('blockquote')) return 'blockquote';
    return 'p';
  }, [editor, draftContent]);

  const handleBlockChange = (block) => {
    if (!editor || !canEditActiveDoc) return;
    const chain = editor.chain().focus();
    if (block === 'h1') chain.toggleHeading({ level: 1 }).run();
    else if (block === 'h2') chain.toggleHeading({ level: 2 }).run();
    else if (block === 'h3') chain.toggleHeading({ level: 3 }).run();
    else if (block === 'blockquote') chain.toggleBlockquote().run();
    else chain.setParagraph().run();
  };

  // File upload validation & submission
  const handleSelectFile = (file) => {
    setUploadError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    const ext = getFileExtension(file.name);
    if (!SUPPORTED_EXTENSIONS.includes(ext)) {
      setSelectedFile(null);
      setUploadError(
        `Unsupported file type "${ext || 'unknown'}". Please select a .txt, .md, or .html file.`,
      );
      return;
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      setSelectedFile(null);
      setUploadError('File exceeds the 2 MB upload limit.');
      return;
    }
    setSelectedFile(file);
  };

  const handleImportSubmit = async (e) => {
    e.preventDefault();
    if (!selectedFile || !activeUserId) return;

    setUploading(true);
    setUploadError(null);
    try {
      const rawContent = await selectedFile.text();
      const effectiveMode =
        uploadMode !== 'create' && activeDoc && canEditActiveDoc ? uploadMode : 'create';

      const { document: resultDoc } = await apiRequest('/api/documents/import', {
        method: 'POST',
        body: JSON.stringify({
          userId: activeUserId,
          fileName: selectedFile.name,
          rawContent,
          targetDocumentId: activeDoc?.id || null,
          mode: effectiveMode,
        }),
      });

      if (resultDoc) {
        if (effectiveMode === 'append' || effectiveMode === 'replace') {
          setDocuments((prev) => prev.map((d) => (d.id === resultDoc.id ? resultDoc : d)));
          lastAppliedContentRef.current = resultDoc.content || '<p></p>';
          setDraftContent(resultDoc.content || '<p></p>');
          setIsDirty(false);
          setSaveState('saved');
          editor?.commands.setContent(resultDoc.content || '<p></p>', { emitUpdate: false });
        } else {
          setDocuments((prev) => [resultDoc, ...prev.filter((d) => d.id !== resultDoc.id)]);
          loadedDocIdRef.current = null;
          setActiveDocId(resultDoc.id);
        }
      }

      setUploadOpen(false);
      setSelectedFile(null);
      setUploadMode('create');
      setMobileSidebarOpen(false);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to import file.');
    } finally {
      setUploading(false);
    }
  };

  // Sharing handlers
  const activeCollaborators = useMemo(() => {
    if (!activeDoc || !Array.isArray(activeDoc.shares)) return [];
    return activeDoc.shares;
  }, [activeDoc]);

  const shareableMembers = useMemo(() => {
    if (!activeUser) return [];
    const existingIds = new Set(activeCollaborators.map((c) => c.userId));
    return users.filter((u) => u.id !== activeUser.id && !existingIds.has(u.id));
  }, [users, activeUser, activeCollaborators]);

  const handleGrantShare = async (e) => {
    e.preventDefault();
    if (!activeDoc || !activeUserId || !shareEmail.trim()) return;
    setShareBusy(true);
    setShareError(null);
    try {
      const { document: updated } = await apiRequest(
        `/api/documents/${encodeURIComponent(activeDoc.id)}/shares`,
        {
          method: 'POST',
          body: JSON.stringify({
            ownerId: activeUserId,
            targetEmail: shareEmail.trim(),
            role: shareRole,
          }),
        },
      );
      if (updated) {
        setDocuments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      }
      setShareEmail('');
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Failed to update sharing.');
    } finally {
      setShareBusy(false);
    }
  };

  const handleUpdateShareRole = async (targetEmail, nextRole) => {
    if (!activeDoc || !activeUserId) return;
    setShareBusy(true);
    setShareError(null);
    try {
      const { document: updated } = await apiRequest(
        `/api/documents/${encodeURIComponent(activeDoc.id)}/shares`,
        {
          method: 'POST',
          body: JSON.stringify({
            ownerId: activeUserId,
            targetEmail,
            role: nextRole,
          }),
        },
      );
      if (updated) {
        setDocuments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      }
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Failed to update permission.');
    } finally {
      setShareBusy(false);
    }
  };

  const handleRevokeShare = async (targetUserId) => {
    if (!activeDoc || !activeUserId) return;
    setShareBusy(true);
    setShareError(null);
    try {
      const { document: updated } = await apiRequest(
        `/api/documents/${encodeURIComponent(activeDoc.id)}/shares/${encodeURIComponent(
          targetUserId,
        )}?ownerId=${encodeURIComponent(activeUserId)}`,
        { method: 'DELETE' },
      );
      if (updated) {
        setDocuments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      }
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Failed to revoke access.');
    } finally {
      setShareBusy(false);
    }
  };

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return documents.filter((d) => {
      const isOwned = activeUser && d.ownerId === activeUser.id;
      if (filter === 'owned' && !isOwned) return false;
      if (filter === 'shared' && isOwned) return false;
      if (!q) return true;
      const stats = getPlainTextStats(d.content);
      return (
        (d.title || '').toLowerCase().includes(q) ||
        (d.ownerName || '').toLowerCase().includes(q) ||
        stats.preview.toLowerCase().includes(q)
      );
    });
  }, [documents, activeUser, filter, searchQuery]);

  const counts = useMemo(() => {
    const owned = activeUser ? documents.filter((d) => d.ownerId === activeUser.id).length : 0;
    const shared = documents.length - owned;
    return { all: documents.length, owned, shared };
  }, [documents, activeUser]);

  if (loadingUsers && !activeUser) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-64 space-y-3 animate-pulse">
          <div className="h-5 w-24 bg-slate-200 rounded mx-auto" />
          <div className="h-3 w-48 bg-slate-200 rounded mx-auto" />
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen h-screen flex bg-slate-50 text-slate-900 overflow-hidden">
      {/* Mobile Sidebar Backdrop */}
      {mobileSidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/25 lg:hidden"
          onClick={() => setMobileSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Left Workspace Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 w-[290px] bg-white border-r border-slate-200 flex flex-col transition-transform duration-200 ease-out lg:static lg:translate-x-0 ${
          mobileSidebarOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand Row */}
        <div className="h-14 px-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Folio
          </span>
          <button
            type="button"
            onClick={() => setMobileSidebarOpen(false)}
            className="p-2 -mr-2 text-slate-500 hover:text-slate-900 rounded-md lg:hidden"
            aria-label="Close document sidebar"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Primary Document Actions */}
        <div className="p-4 border-b border-slate-200 space-y-2.5 shrink-0">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCreateDocument(false)}
              className="flex-1 inline-flex items-center justify-center gap-2 px-3.5 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
            >
              <FilePlus2 className="w-4 h-4 shrink-0" />
              <span>New document</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setUploadError(null);
                setSelectedFile(null);
                setUploadMode('create');
                setUploadOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
              title="Import .txt, .md, or .html file"
            >
              <Upload className="w-4 h-4 shrink-0" />
              <span>Import</span>
            </button>
          </div>

          {/* Search */}
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search documents..."
              aria-label="Search documents"
              className="w-full pl-9 pr-3 py-1.5 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-500"
            />
          </div>

          {/* Segmented Ownership Filter */}
          <div
            className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-lg"
            role="tablist"
            aria-label="Filter documents by ownership"
          >
            {[
              { id: 'all', label: `All (${counts.all})` },
              { id: 'owned', label: `Owned (${counts.owned})` },
              { id: 'shared', label: `Shared (${counts.shared})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                onClick={() => setFilter(tab.id)}
                className={`px-2 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 font-mono-nums ${
                  filter === tab.id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Document List */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
          {loadingDocs ? (
            <div className="p-4 space-y-3" aria-label="Loading documents">
              {[1, 2, 3].map((idx) => (
                <div key={idx} className="space-y-2 py-2 animate-pulse">
                  <div className="h-4 w-3/4 bg-slate-200 rounded" />
                  <div className="h-3 w-1/2 bg-slate-100 rounded" />
                </div>
              ))}
            </div>
          ) : filteredDocuments.length === 0 ? (
            <div className="p-6 text-center space-y-3">
              <FileText className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-medium text-slate-800">
                  {searchQuery ? 'No matching documents' : 'No documents in this view'}
                </p>
                <p className="text-xs text-slate-500 leading-relaxed">
                  {filter === 'shared'
                    ? 'Documents shared with this workspace account will appear here.'
                    : 'Create a blank document, load a sample draft, or import a .txt, .md, or .html file.'}
                </p>
              </div>
              {filter !== 'shared' && (
                <div className="flex flex-col gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => void handleCreateDocument(false)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors"
                  >
                    <FilePlus2 className="w-3.5 h-3.5" />
                    <span>Create document</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCreateDocument(true)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors"
                  >
                    <span>Create sample document</span>
                  </button>
                </div>
              )}
            </div>
          ) : (
            filteredDocuments.map((d) => {
              const isSelected = d.id === activeDocId;
              const role = getUserRoleForDoc(d, activeUser);
              const isOwned = role === 'owner';
              const shareCount = Array.isArray(d.shares) ? d.shares.length : 0;

              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => void handleSelectDocument(d.id)}
                  className={`w-full text-left px-4 py-3.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 ${
                    isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span
                      className={`text-sm font-medium truncate ${
                        isSelected ? 'text-blue-950 font-semibold' : 'text-slate-900'
                      }`}
                    >
                      {d.title || 'Untitled Document'}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 truncate">
                    <span
                      className={
                        isOwned ? 'text-slate-700 font-medium' : 'text-blue-700 font-medium'
                      }
                    >
                      {isOwned
                        ? shareCount > 0
                          ? `Owned · Shared (${shareCount})`
                          : 'Owned'
                        : `Shared by ${(d.ownerName || 'Owner').split(' ')[0]} · ${
                            role === 'editor' ? 'Can edit' : 'View only'
                          }`}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-nums shrink-0">
                      {formatRelativeTime(d.updatedAt)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Workspace Account Switcher Footer */}
        {activeUser && (
          <div ref={accountMenuRef} className="relative p-3 border-t border-slate-200 bg-slate-50/80 shrink-0">
            {accountMenuOpen && (
              <div className="absolute bottom-full left-3 right-3 mb-2 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-50">
                <div className="px-3 py-1.5 text-[11px] font-medium text-slate-400 uppercase tracking-wider">
                  Switch workspace account
                </div>
                {users.map((u) => {
                  const selected = u.id === activeUser.id;
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => void handleSwitchUser(u.id)}
                      className={`w-full text-left px-3 py-2 flex items-center justify-between gap-2 text-xs transition-colors ${
                        selected ? 'bg-blue-50 text-blue-950' : 'hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-medium truncate">{u.name}</div>
                        <div className="text-[11px] text-slate-500 truncate">{u.email}</div>
                      </div>
                      <span className="text-[11px] text-slate-400 shrink-0">{u.roleTitle}</span>
                    </button>
                  );
                })}
              </div>
            )}

            <button
              type="button"
              onClick={() => setAccountMenuOpen((o) => !o)}
              className="w-full flex items-center justify-between gap-2 text-left rounded-lg p-1 hover:bg-white transition-colors"
              aria-expanded={accountMenuOpen}
              aria-label="Switch workspace account"
            >
              <div className="min-w-0">
                <div className="text-sm font-semibold text-slate-900 truncate">
                  {activeUser.name}
                </div>
                <div className="text-xs text-slate-500 truncate">{activeUser.email}</div>
              </div>
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          </div>
        )}
      </aside>

      {/* Main Editor Workspace */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Workspace Top Bar */}
        <header className="h-14 px-4 sm:px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-6 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileSidebarOpen(true)}
              className="p-2 -ml-2 text-slate-600 hover:text-slate-900 rounded-md lg:hidden shrink-0"
              aria-label="Open document list"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 whitespace-nowrap hidden sm:inline">Documents</span>
              <span className="text-slate-300 hidden sm:inline" aria-hidden="true">
                /
              </span>
              <span className="font-semibold text-slate-900 truncate max-w-[220px] sm:max-w-[340px]">
                {activeDoc ? draftTitle || 'Untitled Document' : 'Workspace'}
              </span>
            </div>
          </div>

          {activeDoc && (
            <div className="hidden md:flex items-center gap-2 text-xs text-slate-500 whitespace-nowrap shrink-0">
              <span>
                {isOwnerOfActiveDoc
                  ? 'Owned by you'
                  : `Shared by ${activeDoc.ownerName} · ${
                      canEditActiveDoc ? 'Editor' : 'Viewer'
                    }`}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono-nums">
                {saveState === 'saving'
                  ? 'Saving...'
                  : saveState === 'error'
                  ? 'Save failed'
                  : isDirty
                  ? 'Unsaved changes'
                  : saveState === 'saved'
                  ? 'Saved'
                  : `Updated ${formatRelativeTime(activeDoc.updatedAt)}`}
              </span>
            </div>
          )}

          <div className="flex items-center gap-2 shrink-0">
            {activeDoc && isOwnerOfActiveDoc && (
              <button
                type="button"
                onClick={() => {
                  setShareError(null);
                  setShareOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Share2 className="w-4 h-4 shrink-0" />
                <span>Share</span>
                {activeCollaborators.length > 0 && (
                  <span className="font-mono-nums text-xs text-slate-500">
                    ({activeCollaborators.length})
                  </span>
                )}
              </button>
            )}
            {activeDoc && canEditActiveDoc && (
              <button
                type="button"
                onClick={() => void handleManualSave()}
                disabled={saveState === 'saving'}
                className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  isDirty
                    ? 'bg-blue-600 text-white hover:bg-blue-700'
                    : 'bg-slate-900 text-white hover:bg-slate-800'
                } disabled:opacity-60`}
              >
                <Save className="w-4 h-4 shrink-0" />
                <span>{saveState === 'saving' ? 'Saving...' : isDirty ? 'Save' : 'Saved'}</span>
              </button>
            )}
          </div>
        </header>

        {errorBanner && (
          <div className="px-6 py-2.5 bg-red-50 border-b border-red-200 text-sm text-red-800 flex items-center justify-between gap-4 shrink-0">
            <span className="truncate">{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="text-red-700 hover:text-red-900 text-xs font-medium whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          </div>
        )}

        {!activeDoc ? (
          <main className="flex-1 flex items-center justify-center p-8">
            <div className="max-w-md text-center space-y-4">
              <FileText className="w-10 h-10 text-slate-300 mx-auto" />
              <div className="space-y-1.5">
                <h1 className="text-xl font-semibold text-slate-900">No document selected</h1>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Create a new rich-text document with TipTap, load a sample template, or import a
                  .txt, .md, or .html file.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => void handleCreateDocument(false)}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
                >
                  <FilePlus2 className="w-4 h-4" />
                  <span>New document</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setUploadMode('create');
                    setUploadOpen(true);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors"
                >
                  <Upload className="w-4 h-4" />
                  <span>Import file</span>
                </button>
              </div>
            </div>
          </main>
        ) : (
          <div className="flex-1 flex flex-col min-h-0">
            {canEditActiveDoc ? (
              <div className="px-4 sm:px-6 py-2 bg-white border-b border-slate-200 flex items-center justify-between gap-4 overflow-x-auto shrink-0">
                <div className="flex items-center gap-1">
                  <label className="sr-only" htmlFor="block-style-select">
                    Text style
                  </label>
                  <select
                    id="block-style-select"
                    value={currentBlockValue}
                    onChange={(e) => handleBlockChange(e.target.value)}
                    disabled={!editor}
                    className="h-8 px-2.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-200 rounded-md hover:border-slate-300 focus:outline-none focus:border-blue-500 mr-1.5"
                  >
                    <option value="p">Paragraph</option>
                    <option value="h1">Heading 1</option>
                    <option value="h2">Heading 2</option>
                    <option value="h3">Heading 3</option>
                    <option value="blockquote">Quote</option>
                  </select>

                  <div className="h-5 w-px bg-slate-200 mx-1" aria-hidden="true" />

                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      editor?.chain().focus().toggleBold().run();
                    }}
                    aria-pressed={Boolean(editor?.isActive('bold'))}
                    title="Bold (Ctrl/Cmd + B)"
                    className={`h-8 w-8 inline-flex items-center justify-center rounded-md transition-colors ${
                      editor?.isActive('bold')
                        ? 'bg-blue-50 text-blue-700'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Bold className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      editor?.chain().focus().toggleItalic().run();
                    }}
                    aria-pressed={Boolean(editor?.isActive('italic'))}
                    title="Italic (Ctrl/Cmd + I)"
                    className={`h-8 w-8 inline-flex items-center justify-center rounded-md transition-colors ${
                      editor?.isActive('italic')
                        ? 'bg-blue-50 text-blue-700'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Italic className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      editor?.chain().focus().toggleUnderline().run();
                    }}
                    aria-pressed={Boolean(editor?.isActive('underline'))}
                    title="Underline (Ctrl/Cmd + U)"
                    className={`h-8 w-8 inline-flex items-center justify-center rounded-md transition-colors ${
                      editor?.isActive('underline')
                        ? 'bg-blue-50 text-blue-700'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <Underline className="w-4 h-4" />
                  </button>

                  <div className="h-5 w-px bg-slate-200 mx-1" aria-hidden="true" />

                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      editor?.chain().focus().toggleBulletList().run();
                    }}
                    aria-pressed={Boolean(editor?.isActive('bulletList'))}
                    title="Bulleted list"
                    className={`h-8 w-8 inline-flex items-center justify-center rounded-md transition-colors ${
                      editor?.isActive('bulletList')
                        ? 'bg-blue-50 text-blue-700'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <List className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      editor?.chain().focus().toggleOrderedList().run();
                    }}
                    aria-pressed={Boolean(editor?.isActive('orderedList'))}
                    title="Numbered list"
                    className={`h-8 w-8 inline-flex items-center justify-center rounded-md transition-colors ${
                      editor?.isActive('orderedList')
                        ? 'bg-blue-50 text-blue-700'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <ListOrdered className="w-4 h-4" />
                  </button>

                  <div className="h-5 w-px bg-slate-200 mx-1" aria-hidden="true" />

                  <button
                    type="button"
                    disabled={!editor?.can().undo()}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      editor?.chain().focus().undo().run();
                    }}
                    title="Undo"
                    className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 transition-colors"
                  >
                    <Undo2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    disabled={!editor?.can().redo()}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      editor?.chain().focus().redo().run();
                    }}
                    title="Redo"
                    className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-40 transition-colors"
                  >
                    <Redo2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      editor?.chain().focus().unsetAllMarks().clearNodes().run();
                    }}
                    title="Clear formatting"
                    className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                  >
                    <RemoveFormatting className="w-4 h-4" />
                  </button>

                  <div className="h-5 w-px bg-slate-200 mx-1" aria-hidden="true" />

                  <button
                    type="button"
                    onClick={() => {
                      setUploadError(null);
                      setSelectedFile(null);
                      setUploadMode('append');
                      setUploadOpen(true);
                    }}
                    className="h-8 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap shrink-0"
                    title="Import content from .txt, .md, or .html into this document"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Import into draft</span>
                  </button>
                </div>

                {isOwnerOfActiveDoc && (
                  <div className="flex items-center gap-2 shrink-0">
                    {confirmDeleteId === activeDoc.id ? (
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs text-slate-600 whitespace-nowrap">
                          Delete document?
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleDeleteDocument(activeDoc.id)}
                          className="px-2.5 py-1 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-md whitespace-nowrap"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-1 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(activeDoc.id)}
                        className="h-8 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-md transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="px-6 py-2.5 bg-slate-100 border-b border-slate-200 flex items-center justify-between gap-4 text-xs text-slate-700 shrink-0">
                <div className="flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                  <span>
                    Read-only access · Shared by <strong>{activeDoc.ownerName}</strong>. Request
                    editor access from the owner to make changes.
                  </span>
                </div>
              </div>
            )}

            {/* Document Canvas */}
            <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10 bg-slate-50">
              <div className="max-w-[820px] mx-auto bg-white border border-slate-200 rounded-xl shadow-xs px-6 sm:px-12 py-8 sm:py-12 min-h-[calc(100%-1rem)] flex flex-col">
                <div className="pb-6 mb-6 border-b border-slate-100 space-y-2">
                  <input
                    type="text"
                    value={draftTitle}
                    onChange={(e) => handleTitleChange(e.target.value)}
                    readOnly={!canEditActiveDoc}
                    placeholder="Untitled Document"
                    aria-label="Document title"
                    className="w-full text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 placeholder:text-slate-300 focus:outline-none bg-transparent"
                  />
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-slate-500">
                    <span>Owner: {activeDoc.ownerName}</span>
                    {activeDoc.sourceFileName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Imported from {activeDoc.sourceFileName}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-nums">{editorStats.words} words</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-nums">{editorStats.chars} chars</span>
                    {activeCollaborators.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Shared with {activeCollaborators.length}</span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex-1">
                  <EditorContent editor={editor} />
                </div>
              </div>
            </main>
          </div>
        )}
      </div>

      {/* File Upload / Import Modal */}
      {uploadOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="upload-modal-title"
        >
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 id="upload-modal-title" className="text-base font-semibold text-slate-900">
                Import document from file
              </h2>
              <button
                type="button"
                onClick={() => setUploadOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md"
                aria-label="Close import modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleImportSubmit(e)} className="p-6 space-y-5">
              <div className="text-xs text-slate-600 leading-relaxed bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
                <strong className="text-slate-800">Supported file types:</strong> Plain Text (
                <code className="font-mono-nums">.txt</code>), Markdown (
                <code className="font-mono-nums">.md</code>), and HTML (
                <code className="font-mono-nums">.html</code>) up to 2 MB. Markdown headings, bold,
                italic, and lists are converted into editable rich text.
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(true);
                }}
                onDragLeave={() => setIsDraggingFile(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingFile(false);
                  const dropped = e.dataTransfer.files?.[0] || null;
                  handleSelectFile(dropped);
                }}
                onClick={() => fileInputRef.current?.click()}
                className={`border border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
                  isDraggingFile
                    ? 'border-blue-500 bg-blue-50/60'
                    : 'border-slate-300 hover:border-slate-400 bg-slate-50/50'
                }`}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.md,.html,text/plain,text/markdown,text/html"
                  className="hidden"
                  onChange={(e) => handleSelectFile(e.target.files?.[0] || null)}
                />
                <Upload className="w-6 h-6 text-slate-400 mx-auto mb-2" />
                {selectedFile ? (
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-slate-900">{selectedFile.name}</p>
                    <p className="text-xs text-slate-500 font-mono-nums">
                      {formatBytes(selectedFile.size)} · Click to choose a different file
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1">
                    <p className="text-sm font-medium text-slate-800">
                      Click to choose a file or drag and drop
                    </p>
                    <p className="text-xs text-slate-500">Accepted formats: .txt, .md, .html</p>
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <span className="block text-xs font-medium text-slate-700">Import action</span>
                <div className="space-y-2">
                  <label className="flex items-start gap-2.5 text-sm text-slate-800 cursor-pointer">
                    <input
                      type="radio"
                      name="import-mode"
                      value="create"
                      checked={uploadMode === 'create'}
                      onChange={() => setUploadMode('create')}
                      className="mt-1 accent-blue-600"
                    />
                    <span>
                      <span className="font-medium block">Create a new editable document</span>
                      <span className="text-xs text-slate-500">
                        Uses the file name as the document title.
                      </span>
                    </span>
                  </label>

                  {activeDoc && canEditActiveDoc && (
                    <>
                      <label className="flex items-start gap-2.5 text-sm text-slate-800 cursor-pointer">
                        <input
                          type="radio"
                          name="import-mode"
                          value="append"
                          checked={uploadMode === 'append'}
                          onChange={() => setUploadMode('append')}
                          className="mt-1 accent-blue-600"
                        />
                        <span>
                          <span className="font-medium block">
                            Append to &ldquo;{activeDoc.title}&rdquo;
                          </span>
                          <span className="text-xs text-slate-500">
                            Adds the imported content below your existing draft.
                          </span>
                        </span>
                      </label>

                      <label className="flex items-start gap-2.5 text-sm text-slate-800 cursor-pointer">
                        <input
                          type="radio"
                          name="import-mode"
                          value="replace"
                          checked={uploadMode === 'replace'}
                          onChange={() => setUploadMode('replace')}
                          className="mt-1 accent-blue-600"
                        />
                        <span>
                          <span className="font-medium block">
                            Replace content in &ldquo;{activeDoc.title}&rdquo;
                          </span>
                          <span className="text-xs text-slate-500">
                            Overwrites the current body with the imported file.
                          </span>
                        </span>
                      </label>
                    </>
                  )}
                </div>
              </div>

              {uploadError && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {uploadError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setUploadOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!selectedFile || uploading}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg transition-colors"
                >
                  {uploading ? 'Importing...' : 'Import document'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Share & Collaborators Modal */}
      {shareOpen && activeDoc && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="share-modal-title"
        >
          <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="min-w-0">
                <h2
                  id="share-modal-title"
                  className="text-base font-semibold text-slate-900 truncate"
                >
                  Share &ldquo;{activeDoc.title}&rdquo;
                </h2>
                <p className="text-xs text-slate-500">Owner: {activeDoc.ownerName}</p>
              </div>
              <button
                type="button"
                onClick={() => setShareOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md shrink-0"
                aria-label="Close sharing dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5">
              <form onSubmit={(e) => void handleGrantShare(e)} className="space-y-3">
                <label
                  htmlFor="share-email-input"
                  className="block text-xs font-medium text-slate-700"
                >
                  Grant access to a workspace teammate
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="share-email-input"
                    type="email"
                    list="workspace-member-emails"
                    value={shareEmail}
                    onChange={(e) => setShareEmail(e.target.value)}
                    placeholder="maya.chen@folio.app"
                    required
                    className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  />
                  <datalist id="workspace-member-emails">
                    {shareableMembers.map((m) => (
                      <option key={m.id} value={m.email}>
                        {m.name}
                      </option>
                    ))}
                  </datalist>

                  <select
                    value={shareRole}
                    onChange={(e) => setShareRole(e.target.value)}
                    aria-label="Access permission"
                    className="px-3 py-2 text-sm border border-slate-200 rounded-lg bg-white focus:outline-none focus:border-blue-500"
                  >
                    <option value="viewer">Viewer</option>
                    <option value="editor">Editor</option>
                  </select>

                  <button
                    type="submit"
                    disabled={shareBusy || !shareEmail.trim()}
                    className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg whitespace-nowrap transition-colors"
                  >
                    Grant access
                  </button>
                </div>

                {shareableMembers.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
                    <span>Members:</span>
                    {shareableMembers.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setShareEmail(m.email)}
                        className="px-2 py-0.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded transition-colors"
                      >
                        {m.email}
                      </button>
                    ))}
                  </div>
                )}
              </form>

              {shareError && (
                <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                  {shareError}
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <Users className="w-3.5 h-3.5 text-slate-500" />
                  <span>People with access</span>
                </div>

                <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                  <div className="px-3.5 py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-900 truncate">
                        {activeDoc.ownerName}
                      </div>
                      <div className="text-xs text-slate-500 truncate">{activeDoc.ownerEmail}</div>
                    </div>
                    <span className="text-xs font-medium text-slate-600 shrink-0 inline-flex items-center gap-1">
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>Owner</span>
                    </span>
                  </div>

                  {activeCollaborators.length === 0 ? (
                    <div className="px-3.5 py-4 text-xs text-slate-500 text-center">
                      Only you can access this document. Add an email above to share it.
                    </div>
                  ) : (
                    activeCollaborators.map((collab) => (
                      <div
                        key={collab.userId}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">
                            {collab.name}
                          </div>
                          <div className="text-xs text-slate-500 truncate">{collab.email}</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <select
                            value={collab.role}
                            disabled={shareBusy}
                            onChange={(e) =>
                              void handleUpdateShareRole(collab.email, e.target.value)
                            }
                            aria-label={`Permission for ${collab.email}`}
                            className="px-2 py-1 text-xs border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none focus:border-blue-500"
                          >
                            <option value="viewer">Viewer</option>
                            <option value="editor">Editor</option>
                          </select>
                          <button
                            type="button"
                            disabled={shareBusy}
                            onClick={() => void handleRevokeShare(collab.userId)}
                            className="text-xs font-medium text-slate-500 hover:text-red-700 px-2 py-1 rounded-md hover:bg-red-50 transition-colors"
                          >
                            Revoke
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            <div className="px-6 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-4">
              <span className="text-xs text-slate-500">
                Switch workspace accounts in the bottom-left footer to preview access.
              </span>
              <button
                type="button"
                onClick={() => setShareOpen(false)}
                className="px-4 py-1.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <DocumentWorkspace />
    </ErrorBoundary>
  );
}
