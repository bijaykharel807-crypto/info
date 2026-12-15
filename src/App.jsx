/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bold,
  Check,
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
const LOCAL_STORE_STORAGE_KEY = 'folio.localStore.v1';
const SUPPORTED_EXTENSIONS = ['.txt', '.md', '.html'];
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;

function createSeedLocalStore() {
  const now = new Date();
  const minsAgo = (m) => new Date(now.getTime() - m * 60_000).toISOString();

  return {
    users: [
      {
        id: 'user-rita',
        name: 'Rita Kharel',
        email: 'ritakharel807@gmail.com',
        roleTitle: 'Product Lead',
      },
      {
        id: 'user-maya',
        name: 'Maya Chen',
        email: 'maya.chen@folio.app',
        roleTitle: 'Staff Engineer',
      },
      {
        id: 'user-liam',
        name: 'Liam Patel',
        email: 'liam.patel@folio.app',
        roleTitle: 'Design Director',
      },
      {
        id: 'user-sofia',
        name: 'Sofia Rossi',
        email: 'sofia.rossi@folio.app',
        roleTitle: 'Operations',
      },
    ],
    documents: [
      {
        id: 'doc-q4-roadmap',
        title: 'Q4 Product Architecture & Release Plan',
        content:
          '<h1>Q4 Release Priorities</h1>' +
          '<p>This document outlines the core engineering and design deliverables for our upcoming release window. Keep updates concise so reviewers can scan status quickly.</p>' +
          '<h2>1. Core Editing Experience</h2>' +
          '<ul><li><strong>Rich-text formatting:</strong> Support bold, italic, underline, structural headings, and ordered or unordered lists.</li><li><strong>File ingestion:</strong> Convert uploaded <u>Markdown</u> and plain-text notes directly into editable drafts.</li></ul>' +
          '<h2>2. Collaboration Milestones</h2>' +
          '<ol><li>Finalize role-based document sharing between workspace members.</li><li>Verify persistent storage across browser refreshes.</li><li>Complete accessibility review for keyboard navigation.</li></ol>',
        ownerId: 'user-rita',
        ownerName: 'Rita Kharel',
        ownerEmail: 'ritakharel807@gmail.com',
        shares: [
          {
            userId: 'user-maya',
            name: 'Maya Chen',
            email: 'maya.chen@folio.app',
            role: 'editor',
            sharedAt: minsAgo(45),
          },
          {
            userId: 'user-liam',
            name: 'Liam Patel',
            email: 'liam.patel@folio.app',
            role: 'viewer',
            sharedAt: minsAgo(30),
          },
        ],
        sourceFileName: null,
        createdAt: minsAgo(180),
        updatedAt: minsAgo(12),
      },
      {
        id: 'doc-design-notes',
        title: 'Editorial Typography & Spacing Notes',
        content:
          '<h2>Layout Principles</h2>' +
          '<p>Our workspace prioritizes <strong>calm readability</strong> and clear visual hierarchy over decorative chrome. Line lengths stay constrained around 68 characters for comfortable long-form drafting.</p>' +
          '<h3>Checklist for Reviews</h3>' +
          '<ul><li>Verify heading scale contrast between H1, H2, and body paragraphs.</li><li>Keep metadata unboxed and scannable with subtle separators.</li></ul>',
        ownerId: 'user-liam',
        ownerName: 'Liam Patel',
        ownerEmail: 'liam.patel@folio.app',
        shares: [
          {
            userId: 'user-rita',
            name: 'Rita Kharel',
            email: 'ritakharel807@gmail.com',
            role: 'editor',
            sharedAt: minsAgo(90),
          },
        ],
        sourceFileName: null,
        createdAt: minsAgo(240),
        updatedAt: minsAgo(55),
      },
      {
        id: 'doc-ops-runbook',
        title: 'Incident Triage & Escalation Runbook',
        content:
          '<h1>On-Call Triage Protocol</h1>' +
          '<p>Use this runbook when investigating elevated API latency or persistence errors during production hours.</p>' +
          '<ol><li>Inspect recent deployment logs and confirm storage write permissions.</li><li>Verify read/write round-trips against the document API.</li><li>Post an incident summary to the engineering channel within 15 minutes.</li></ol>',
        ownerId: 'user-maya',
        ownerName: 'Maya Chen',
        ownerEmail: 'maya.chen@folio.app',
        shares: [
          {
            userId: 'user-rita',
            name: 'Rita Kharel',
            email: 'ritakharel807@gmail.com',
            role: 'viewer',
            sharedAt: minsAgo(120),
          },
        ],
        sourceFileName: 'triage-runbook.md',
        createdAt: minsAgo(360),
        updatedAt: minsAgo(110),
      },
    ],
  };
}

function readLocalStore() {
  try {
    const raw = localStorage.getItem(LOCAL_STORE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed?.users) && Array.isArray(parsed?.documents)) {
        return parsed;
      }
    }
  } catch {
    // Fall through to seed store
  }
  const seeded = createSeedLocalStore();
  localStorage.setItem(LOCAL_STORE_STORAGE_KEY, JSON.stringify(seeded));
  return seeded;
}

function writeLocalStore(store) {
  localStorage.setItem(LOCAL_STORE_STORAGE_KEY, JSON.stringify(store));
}

function escapeHtmlText(text) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sanitizeClientHtml(html) {
  return html
    .replace(/<\s*(script|style|iframe|object|embed|link|meta)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '')
    .replace(/<\s*(script|style|iframe|object|embed|link|meta)[^>]*\/?\s*>/gi, '')
    .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript\s*:/gi, '');
}

function formatInlineMd(line) {
  let escaped = escapeHtmlText(line);
  escaped = escaped.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  escaped = escaped.replace(/__(.+?)__/g, '<u>$1</u>');
  escaped = escaped.replace(/\*(.+?)\*/g, '<em>$1</em>');
  escaped = escaped.replace(/_(.+?)_/g, '<em>$1</em>');
  return escaped;
}

function convertClientFileToHtml(fileName, rawContent) {
  const ext = getFileExtension(fileName);
  if (ext === '.md') {
    const lines = rawContent.replace(/\r\n/g, '\n').split('\n');
    const htmlParts = [];
    let inUl = false;
    let inOl = false;

    const closeLists = () => {
      if (inUl) {
        htmlParts.push('</ul>');
        inUl = false;
      }
      if (inOl) {
        htmlParts.push('</ol>');
        inOl = false;
      }
    };

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) {
        closeLists();
        continue;
      }
      if (line.startsWith('### ')) {
        closeLists();
        htmlParts.push(`<h3>${formatInlineMd(line.slice(4))}</h3>`);
        continue;
      }
      if (line.startsWith('## ')) {
        closeLists();
        htmlParts.push(`<h2>${formatInlineMd(line.slice(3))}</h2>`);
        continue;
      }
      if (line.startsWith('# ')) {
        closeLists();
        htmlParts.push(`<h1>${formatInlineMd(line.slice(2))}</h1>`);
        continue;
      }
      if (line.startsWith('> ')) {
        closeLists();
        htmlParts.push(`<blockquote>${formatInlineMd(line.slice(2))}</blockquote>`);
        continue;
      }
      if (/^[-*]\s+/.test(line)) {
        if (inOl) {
          htmlParts.push('</ol>');
          inOl = false;
        }
        if (!inUl) {
          htmlParts.push('<ul>');
          inUl = true;
        }
        htmlParts.push(`<li>${formatInlineMd(line.replace(/^[-*]\s+/, ''))}</li>`);
        continue;
      }
      if (/^\d+\.\s+/.test(line)) {
        if (inUl) {
          htmlParts.push('</ul>');
          inUl = false;
        }
        if (!inOl) {
          htmlParts.push('<ol>');
          inOl = true;
        }
        htmlParts.push(`<li>${formatInlineMd(line.replace(/^\d+\.\s+/, ''))}</li>`);
        continue;
      }
      closeLists();
      htmlParts.push(`<p>${formatInlineMd(line)}</p>`);
    }
    closeLists();
    return htmlParts.join('') || '<p></p>';
  }

  if (ext === '.html') {
    const bodyMatch = rawContent.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
    const extracted = bodyMatch ? bodyMatch[1] : rawContent;
    return sanitizeClientHtml(extracted).trim() || '<p></p>';
  }

  const blocks = rawContent
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);
  if (blocks.length === 0) return '<p></p>';
  return blocks.map((block) => `<p>${escapeHtmlText(block).replace(/\n/g, '<br />')}</p>`).join('');
}

function formatRelativeTime(iso) {
  const diffMs = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

function getPlainTextStats(html) {
  if (typeof document === 'undefined') {
    return { words: 0, chars: 0, preview: '' };
  }
  const el = document.createElement('div');
  el.innerHTML = html;
  const text = (el.textContent || el.innerText || '').replace(/\s+/g, ' ').trim();
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;
  const preview = text.length > 90 ? `${text.slice(0, 90)}…` : text;
  return { words, chars: text.length, preview };
}

function getUserRoleForDoc(doc, userId) {
  if (doc.ownerId === userId) return 'owner';
  const share = doc.shares.find((s) => s.userId === userId);
  return share ? share.role : null;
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

export default function App() {
  const [users, setUsers] = useState([]);
  const [activeUserId, setActiveUserId] = useState(() => {
    return localStorage.getItem(ACTIVE_USER_STORAGE_KEY) || '';
  });
  const [documents, setDocuments] = useState([]);
  const [activeDocId, setActiveDocId] = useState(() => {
    return localStorage.getItem(ACTIVE_DOC_STORAGE_KEY);
  });

  const [loading, setLoading] = useState(true);
  const [errorBanner, setErrorBanner] = useState(null);
  const [filter, setFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  // Draft editing state
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const [saveState, setSaveState] = useState('idle');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [editorStats, setEditorStats] = useState({
    words: 0,
    chars: 0,
  });

  // Rich-text toolbar state
  const [formatState, setFormatState] = useState({
    bold: false,
    italic: false,
    underline: false,
    unorderedList: false,
    orderedList: false,
    block: 'p',
  });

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

  const editorRef = useRef(null);
  const loadedDocIdRef = useRef(null);
  const loadedDocVersionRef = useRef('');
  const autosaveTimerRef = useRef(null);
  const fileInputRef = useRef(null);
  const localModeRef = useRef(false);

  const apiRequest = useCallback(async (url, options, fallbackHandler) => {
    if (localModeRef.current) {
      return fallbackHandler();
    }
    try {
      const res = await fetch(url, options);
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.toLowerCase().includes('application/json')) {
        localModeRef.current = true;
        return fallbackHandler();
      }
      const json = await res.json();
      if (!res.ok) {
        throw new Error(json?.error || 'Request failed.');
      }
      return json;
    } catch (err) {
      if (err instanceof TypeError) {
        localModeRef.current = true;
        return fallbackHandler();
      }
      throw err;
    }
  }, []);

  const activeUser = useMemo(
    () => users.find((u) => u.id === activeUserId) || null,
    [users, activeUserId],
  );

  const activeDoc = useMemo(
    () => documents.find((d) => d.id === activeDocId) || null,
    [documents, activeDocId],
  );

  const activePermission = useMemo(() => {
    if (!activeDoc || !activeUserId) return null;
    return getUserRoleForDoc(activeDoc, activeUserId);
  }, [activeDoc, activeUserId]);

  const canEditActiveDoc = activePermission === 'owner' || activePermission === 'editor';
  const isOwnerOfActiveDoc = activePermission === 'owner';

  const loadWorkspace = useCallback(
    async (preferredUserId) => {
      setLoading(true);
      setErrorBanner(null);
      try {
        const usersJson = await apiRequest('/api/users', undefined, () => {
          const store = readLocalStore();
          return { users: store.users };
        });
        const availableUsers = usersJson.users || [];
        setUsers(availableUsers);

        const resolvedUserId =
          availableUsers.find((u) => u.id === (preferredUserId || activeUserId))?.id ||
          availableUsers[0]?.id ||
          '';

        if (resolvedUserId) {
          setActiveUserId(resolvedUserId);
          localStorage.setItem(ACTIVE_USER_STORAGE_KEY, resolvedUserId);

          const docsJson = await apiRequest(
            `/api/documents?userId=${encodeURIComponent(resolvedUserId)}`,
            undefined,
            () => {
              const store = readLocalStore();
              const visibleDocs = store.documents
                .filter(
                  (doc) =>
                    doc.ownerId === resolvedUserId ||
                    doc.shares.some((s) => s.userId === resolvedUserId),
                )
                .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
              return { documents: visibleDocs };
            },
          );
          setDocuments(docsJson.documents);

          setActiveDocId((prevId) => {
            const savedId = prevId || localStorage.getItem(ACTIVE_DOC_STORAGE_KEY);
            if (savedId && docsJson.documents.some((d) => d.id === savedId)) {
              return savedId;
            }
            return docsJson.documents[0]?.id || null;
          });
        }
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to load workspace.');
      } finally {
        setLoading(false);
      }
    },
    [activeUserId, apiRequest],
  );

  useEffect(() => {
    void loadWorkspace();
    // Initial mount load
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sync activeDocId to localStorage
  useEffect(() => {
    if (activeDocId) {
      localStorage.setItem(ACTIVE_DOC_STORAGE_KEY, activeDocId);
    } else {
      localStorage.removeItem(ACTIVE_DOC_STORAGE_KEY);
    }
  }, [activeDocId]);

  // Populate editor DOM only when switching documents or receiving an external import/reload
  useEffect(() => {
    if (!activeDoc) {
      loadedDocIdRef.current = null;
      loadedDocVersionRef.current = '';
      setDraftTitle('');
      setDraftContent('');
      setIsDirty(false);
      setEditorStats({ words: 0, chars: 0 });
      if (editorRef.current) {
        editorRef.current.innerHTML = '';
      }
      return;
    }

    const versionKey = `${activeDoc.id}:${activeDoc.sourceFileName || ''}:${activeDoc.updatedAt}`;
    const isNewDocSelection = loadedDocIdRef.current !== activeDoc.id;

    if (isNewDocSelection) {
      loadedDocIdRef.current = activeDoc.id;
      loadedDocVersionRef.current = versionKey;
      setDraftTitle(activeDoc.title);
      setDraftContent(activeDoc.content);
      setIsDirty(false);
      setSaveState('idle');
      setConfirmDeleteId(null);
      if (editorRef.current) {
        editorRef.current.innerHTML = activeDoc.content || '<p></p>';
      }
      const stats = getPlainTextStats(activeDoc.content);
      setEditorStats({ words: stats.words, chars: stats.chars });
    }
  }, [activeDoc]);

  const syncFormatState = useCallback(() => {
    if (!editorRef.current) return;
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return;
    const anchor = selection.anchorNode;
    if (!anchor || !editorRef.current.contains(anchor)) return;

    const rawBlock = String(document.queryCommandValue('formatBlock') || 'p')
      .toLowerCase()
      .replace(/[<>]/g, '');
    const block =
      rawBlock === 'h1' || rawBlock === 'h2' || rawBlock === 'h3' || rawBlock === 'blockquote'
        ? rawBlock
        : 'p';

    setFormatState({
      bold: document.queryCommandState('bold'),
      italic: document.queryCommandState('italic'),
      underline: document.queryCommandState('underline'),
      unorderedList: document.queryCommandState('insertUnorderedList'),
      orderedList: document.queryCommandState('insertOrderedList'),
      block,
    });
  }, []);

  useEffect(() => {
    const handleSelectionChange = () => syncFormatState();
    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, [syncFormatState]);

  const persistDocument = useCallback(
    async (docId, titleToSave, contentToSave) => {
      if (!activeUserId) return;
      setSaveState('saving');
      setErrorBanner(null);
      try {
        const json = await apiRequest(
          `/api/documents/${encodeURIComponent(docId)}`,
          {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId: activeUserId,
              title: titleToSave,
              content: contentToSave,
            }),
          },
          () => {
            const store = readLocalStore();
            const doc = store.documents.find((d) => d.id === docId);
            if (!doc) throw new Error('Document not found.');
            const role = getUserRoleForDoc(doc, activeUserId);
            if (role !== 'owner' && role !== 'editor') {
              throw new Error('You do not have edit permission for this document.');
            }
            doc.title = String(titleToSave || '').trim() || 'Untitled Document';
            doc.content = sanitizeClientHtml(contentToSave);
            doc.updatedAt = new Date().toISOString();
            writeLocalStore(store);
            return { document: doc };
          },
        );
        if (!json.document) {
          throw new Error('Failed to save document.');
        }

        const updated = json.document;
        setDocuments((prev) =>
          prev
            .map((d) => (d.id === updated.id ? updated : d))
            .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()),
        );
        setIsDirty(false);
        setSaveState('saved');
      } catch (err) {
        setSaveState('error');
        setErrorBanner(err instanceof Error ? err.message : 'Unable to save document.');
      }
    },
    [activeUserId, apiRequest],
  );

  // Debounced autosave while editing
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
    const currentHtml = editorRef.current ? editorRef.current.innerHTML : draftContent;
    await persistDocument(activeDoc.id, draftTitle, currentHtml);
  }, [activeDoc, canEditActiveDoc, draftContent, draftTitle, persistDocument]);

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
    setUserMenuOpen(false);
    if (nextUserId === activeUserId) return;

    if (isDirty && activeDoc && canEditActiveDoc) {
      await persistDocument(activeDoc.id, draftTitle, draftContent);
    }

    setActiveUserId(nextUserId);
    localStorage.setItem(ACTIVE_USER_STORAGE_KEY, nextUserId);
    setLoading(true);
    setErrorBanner(null);

    try {
      const json = await apiRequest(
        `/api/documents?userId=${encodeURIComponent(nextUserId)}`,
        undefined,
        () => {
          const store = readLocalStore();
          const visibleDocs = store.documents
            .filter(
              (doc) =>
                doc.ownerId === nextUserId || doc.shares.some((s) => s.userId === nextUserId),
            )
            .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
          return { documents: visibleDocs };
        },
      );
      setDocuments(json.documents);
      loadedDocIdRef.current = null;
      setActiveDocId((prevId) => {
        if (prevId && json.documents.some((d) => d.id === prevId)) {
          return prevId;
        }
        return json.documents[0]?.id || null;
      });
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to switch account.');
    } finally {
      setLoading(false);
    }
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

  const handleCreateDocument = async () => {
    if (!activeUserId) return;
    if (isDirty && activeDoc && canEditActiveDoc) {
      await persistDocument(activeDoc.id, draftTitle, draftContent);
    }
    setErrorBanner(null);

    try {
      const json = await apiRequest(
        '/api/documents',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: activeUserId,
            title: 'Untitled Document',
            content: '<p></p>',
          }),
        },
        () => {
          const store = readLocalStore();
          const owner = store.users.find((u) => u.id === activeUserId);
          if (!owner) throw new Error('Valid user account is required.');
          const now = new Date().toISOString();
          const doc = {
            id: `doc-${Math.random().toString(36).slice(2, 10)}`,
            title: 'Untitled Document',
            content: '<p></p>',
            ownerId: owner.id,
            ownerName: owner.name,
            ownerEmail: owner.email,
            shares: [],
            sourceFileName: null,
            createdAt: now,
            updatedAt: now,
          };
          store.documents.unshift(doc);
          writeLocalStore(store);
          return { document: doc };
        },
      );
      if (!json.document) {
        throw new Error('Unable to create document.');
      }
      const created = json.document;
      setDocuments((prev) => [created, ...prev]);
      loadedDocIdRef.current = null;
      setActiveDocId(created.id);
      setFilter('all');
      setMobileSidebarOpen(false);

      window.setTimeout(() => {
        editorRef.current?.focus();
      }, 40);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Failed to create document.');
    }
  };

  const handleDeleteDocument = async (docId) => {
    if (!activeUserId) return;
    setErrorBanner(null);
    try {
      await apiRequest(
        `/api/documents/${encodeURIComponent(docId)}?userId=${encodeURIComponent(activeUserId)}`,
        { method: 'DELETE' },
        () => {
          const store = readLocalStore();
          const idx = store.documents.findIndex((d) => d.id === docId);
          if (idx === -1) throw new Error('Document not found.');
          if (store.documents[idx].ownerId !== activeUserId) {
            throw new Error('Only the document owner can delete this document.');
          }
          store.documents.splice(idx, 1);
          writeLocalStore(store);
          return { deletedId: docId };
        },
      );

      setDocuments((prev) => {
        const remaining = prev.filter((d) => d.id !== docId);
        if (activeDocId === docId) {
          loadedDocIdRef.current = null;
          setActiveDocId(remaining[0]?.id || null);
        }
        return remaining;
      });
      setConfirmDeleteId(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Unable to delete document.');
    }
  };

  const handleEditorInput = () => {
    if (!editorRef.current || !canEditActiveDoc) return;
    const html = editorRef.current.innerHTML;
    setDraftContent(html);
    setIsDirty(true);
    setSaveState('idle');
    const stats = getPlainTextStats(html);
    setEditorStats({ words: stats.words, chars: stats.chars });
    syncFormatState();
  };

  const handleTitleChange = (nextTitle) => {
    if (!canEditActiveDoc) return;
    setDraftTitle(nextTitle);
    setIsDirty(true);
    setSaveState('idle');
  };

  const execCommand = (command, value) => {
    if (!editorRef.current || !canEditActiveDoc) return;
    editorRef.current.focus();
    document.execCommand(command, false, value);
    handleEditorInput();
  };

  const handleBlockChange = (block) => {
    if (!editorRef.current || !canEditActiveDoc) return;
    editorRef.current.focus();
    document.execCommand('formatBlock', false, block);
    handleEditorInput();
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

      const json = await apiRequest(
        '/api/documents/import',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: activeUserId,
            fileName: selectedFile.name,
            rawContent,
            targetDocumentId: effectiveMode !== 'create' ? activeDoc?.id : undefined,
            mode: effectiveMode,
          }),
        },
        () => {
          const store = readLocalStore();
          const user = store.users.find((u) => u.id === activeUserId);
          if (!user) throw new Error('Valid user account is required.');
          const ext = getFileExtension(selectedFile.name);
          if (!SUPPORTED_EXTENSIONS.includes(ext)) {
            throw new Error(
              `Unsupported file type "${ext || 'unknown'}". Supported formats: .txt, .md, .html.`,
            );
          }
          const convertedHtml = convertClientFileToHtml(selectedFile.name, rawContent);
          const now = new Date().toISOString();

          if (effectiveMode === 'append' || effectiveMode === 'replace') {
            const targetDoc = store.documents.find((d) => d.id === activeDoc?.id);
            if (!targetDoc) throw new Error('Target document not found.');
            const role = getUserRoleForDoc(targetDoc, user.id);
            if (role !== 'owner' && role !== 'editor') {
              throw new Error('You do not have permission to edit this document.');
            }
            targetDoc.content =
              effectiveMode === 'replace'
                ? convertedHtml
                : `${targetDoc.content || ''}${convertedHtml}`;
            targetDoc.sourceFileName = selectedFile.name;
            targetDoc.updatedAt = now;
            writeLocalStore(store);
            return { document: targetDoc };
          }

          const dotIndex = selectedFile.name.lastIndexOf('.');
          const rawBase = dotIndex >= 0 ? selectedFile.name.slice(0, dotIndex) : selectedFile.name;
          const baseTitle = rawBase.replace(/[-_]+/g, ' ').trim();
          const newDoc = {
            id: `doc-${Math.random().toString(36).slice(2, 10)}`,
            title: baseTitle || 'Imported Document',
            content: convertedHtml,
            ownerId: user.id,
            ownerName: user.name,
            ownerEmail: user.email,
            shares: [],
            sourceFileName: selectedFile.name,
            createdAt: now,
            updatedAt: now,
          };
          store.documents.unshift(newDoc);
          writeLocalStore(store);
          return { document: newDoc };
        },
      );
      if (!json.document) {
        throw new Error('Failed to import file.');
      }

      const importedDoc = json.document;
      setDocuments((prev) => {
        const exists = prev.some((d) => d.id === importedDoc.id);
        const updated = exists
          ? prev.map((d) => (d.id === importedDoc.id ? importedDoc : d))
          : [importedDoc, ...prev];
        return updated.sort(
          (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
        );
      });

      loadedDocIdRef.current = null;
      setActiveDocId(importedDoc.id);
      if (editorRef.current) {
        editorRef.current.innerHTML = importedDoc.content;
      }
      setDraftTitle(importedDoc.title);
      setDraftContent(importedDoc.content);
      setIsDirty(false);
      setSaveState('saved');
      const stats = getPlainTextStats(importedDoc.content);
      setEditorStats({ words: stats.words, chars: stats.chars });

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
  const handleGrantShare = async (e) => {
    e.preventDefault();
    if (!activeDoc || !activeUserId || !shareEmail.trim()) return;
    setShareBusy(true);
    setShareError(null);
    try {
      const json = await apiRequest(
        `/api/documents/${encodeURIComponent(activeDoc.id)}/shares`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ownerId: activeUserId,
            targetEmail: shareEmail.trim(),
            role: shareRole,
          }),
        },
        () => {
          const store = readLocalStore();
          const doc = store.documents.find((d) => d.id === activeDoc.id);
          if (!doc) throw new Error('Document not found.');
          if (doc.ownerId !== activeUserId) {
            throw new Error('Only the document owner can manage sharing.');
          }
          const normalized = shareEmail.trim().toLowerCase();
          const targetUser = store.users.find((u) => u.email.toLowerCase() === normalized);
          if (!targetUser) {
            throw new Error('No workspace user found with that email address.');
          }
          if (targetUser.id === doc.ownerId) {
            throw new Error('The document owner already has full access.');
          }
          const normalizedRole = shareRole === 'editor' ? 'editor' : 'viewer';
          const existing = doc.shares.find((s) => s.userId === targetUser.id);
          if (existing) {
            existing.role = normalizedRole;
            existing.sharedAt = new Date().toISOString();
          } else {
            doc.shares.push({
              userId: targetUser.id,
              name: targetUser.name,
              email: targetUser.email,
              role: normalizedRole,
              sharedAt: new Date().toISOString(),
            });
          }
          doc.updatedAt = new Date().toISOString();
          writeLocalStore(store);
          return { document: doc };
        },
      );
      if (!json.document) {
        throw new Error('Unable to share document.');
      }
      const updated = json.document;
      setDocuments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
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
      const json = await apiRequest(
        `/api/documents/${encodeURIComponent(activeDoc.id)}/shares`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ownerId: activeUserId,
            targetEmail,
            role: nextRole,
          }),
        },
        () => {
          const store = readLocalStore();
          const doc = store.documents.find((d) => d.id === activeDoc.id);
          if (!doc) throw new Error('Document not found.');
          if (doc.ownerId !== activeUserId) {
            throw new Error('Only the document owner can manage sharing.');
          }
          const targetUser = store.users.find(
            (u) => u.email.toLowerCase() === targetEmail.toLowerCase(),
          );
          if (!targetUser) throw new Error('User not found.');
          const existing = doc.shares.find((s) => s.userId === targetUser.id);
          if (existing) {
            existing.role = nextRole === 'editor' ? 'editor' : 'viewer';
            existing.sharedAt = new Date().toISOString();
          }
          doc.updatedAt = new Date().toISOString();
          writeLocalStore(store);
          return { document: doc };
        },
      );
      if (!json.document) {
        throw new Error('Unable to update role.');
      }
      const updated = json.document;
      setDocuments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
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
      const json = await apiRequest(
        `/api/documents/${encodeURIComponent(activeDoc.id)}/shares/${encodeURIComponent(targetUserId)}?ownerId=${encodeURIComponent(activeUserId)}`,
        { method: 'DELETE' },
        () => {
          const store = readLocalStore();
          const doc = store.documents.find((d) => d.id === activeDoc.id);
          if (!doc) throw new Error('Document not found.');
          if (doc.ownerId !== activeUserId) {
            throw new Error('Only the document owner can revoke access.');
          }
          doc.shares = doc.shares.filter((s) => s.userId !== targetUserId);
          doc.updatedAt = new Date().toISOString();
          writeLocalStore(store);
          return { document: doc };
        },
      );
      if (!json.document) {
        throw new Error('Unable to revoke access.');
      }
      const updated = json.document;
      setDocuments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
    } catch (err) {
      setShareError(err instanceof Error ? err.message : 'Failed to revoke access.');
    } finally {
      setShareBusy(false);
    }
  };

  const filteredDocuments = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return documents.filter((doc) => {
      const isOwned = doc.ownerId === activeUserId;
      if (filter === 'owned' && !isOwned) return false;
      if (filter === 'shared' && isOwned) return false;
      if (!query) return true;
      const stats = getPlainTextStats(doc.content);
      return (
        doc.title.toLowerCase().includes(query) ||
        doc.ownerName.toLowerCase().includes(query) ||
        stats.preview.toLowerCase().includes(query)
      );
    });
  }, [documents, activeUserId, filter, searchQuery]);

  const counts = useMemo(() => {
    const owned = documents.filter((d) => d.ownerId === activeUserId).length;
    const shared = documents.length - owned;
    return { all: documents.length, owned, shared };
  }, [documents, activeUserId]);

  const shareableUsers = useMemo(() => {
    if (!activeDoc) return [];
    return users.filter(
      (u) =>
        u.id !== activeDoc.ownerId &&
        !activeDoc.shares.some((s) => s.userId === u.id),
    );
  }, [users, activeDoc]);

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
              onClick={() => void handleCreateDocument()}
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
          {loading ? (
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
                    ? 'Documents shared with you by teammates will appear here.'
                    : 'Create a blank document or import a .txt, .md, or .html file to begin.'}
                </p>
              </div>
              {filter !== 'shared' && (
                <button
                  type="button"
                  onClick={() => void handleCreateDocument()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors"
                >
                  <FilePlus2 className="w-3.5 h-3.5" />
                  <span>Create document</span>
                </button>
              )}
            </div>
          ) : (
            filteredDocuments.map((doc) => {
              const isSelected = doc.id === activeDocId;
              const role = getUserRoleForDoc(doc, activeUserId);
              const isOwned = role === 'owner';

              return (
                <button
                  key={doc.id}
                  type="button"
                  onClick={() => void handleSelectDocument(doc.id)}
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
                      {doc.title || 'Untitled Document'}
                    </span>
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500 truncate">
                    <span className={isOwned ? 'text-slate-700 font-medium' : 'text-blue-700 font-medium'}>
                      {isOwned
                        ? doc.shares.length > 0
                          ? `Owned · Shared (${doc.shares.length})`
                          : 'Owned'
                        : `Shared by ${doc.ownerName.split(' ')[0]} · ${
                            role === 'editor' ? 'Can edit' : 'View only'
                          }`}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-nums shrink-0">
                      {formatRelativeTime(doc.updatedAt)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Account Switcher Footer (Demo Multi-User Sharing) */}
        <div className="p-3 border-t border-slate-200 bg-slate-50/80 relative shrink-0">
          {userMenuOpen && (
            <div className="absolute bottom-full left-3 right-3 mb-2 bg-white border border-slate-200 rounded-xl shadow-lg overflow-hidden z-50">
              <div className="px-3 py-2 border-b border-slate-100 text-xs font-medium text-slate-500">
                Switch active account to test sharing
              </div>
              <div className="divide-y divide-slate-100">
                {users.map((u) => {
                  const current = u.id === activeUserId;
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => void handleSwitchUser(u.id)}
                      className={`w-full px-3 py-2.5 text-left flex items-center justify-between gap-2 hover:bg-slate-50 transition-colors ${
                        current ? 'bg-blue-50/60' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 truncate">{u.name}</div>
                        <div className="text-xs text-slate-500 truncate">{u.email}</div>
                      </div>
                      {current && <Check className="w-4 h-4 text-blue-600 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={() => setUserMenuOpen((prev) => !prev)}
            className="w-full px-2.5 py-2 flex items-center justify-between gap-2 rounded-lg hover:bg-white border border-transparent hover:border-slate-200 transition-colors text-left"
          >
            <div className="min-w-0">
              <div className="text-xs text-slate-500">Signed in as</div>
              <div className="text-sm font-semibold text-slate-900 truncate">
                {activeUser ? activeUser.name : 'Loading...'}
              </div>
              <div className="text-xs text-slate-500 truncate">
                {activeUser ? activeUser.email : ''}
              </div>
            </div>
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          </button>
        </div>
      </aside>

      {/* Main Editor Workspace */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Workspace Top Bar (3-zone layout) */}
        <header className="h-14 px-4 sm:px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-6 shrink-0">
          {/* Zone 1: Breadcrumb & Mobile Menu */}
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

          {/* Zone 2: Quiet Metadata */}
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

          {/* Zone 3: Primary Actions */}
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
                {activeDoc.shares.length > 0 && (
                  <span className="font-mono-nums text-xs text-slate-500">
                    ({activeDoc.shares.length})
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

        {/* Error Alert */}
        {errorBanner && (
          <div className="px-6 py-2.5 bg-red-50 border-b border-red-200 text-sm text-red-800 flex items-center justify-between gap-4 shrink-0">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              className="text-red-700 hover:text-red-900 text-xs font-medium whitespace-nowrap"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Active Document Workspace */}
        {!activeDoc ? (
          <main className="flex-1 flex items-center justify-center p-8">
            <div className="max-w-md text-center space-y-4">
              <FileText className="w-10 h-10 text-slate-300 mx-auto" />
              <div className="space-y-1.5">
                <h1 className="text-xl font-semibold text-slate-900">No document selected</h1>
                <p className="text-sm text-slate-600 leading-relaxed">
                  Create a new rich-text document or import a .txt, .md, or .html file from your
                  computer to start writing.
                </p>
              </div>
              <div className="flex items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => void handleCreateDocument()}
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
            {/* Formatting Toolbar OR Read-Only Notice */}
            {canEditActiveDoc ? (
              <div className="px-4 sm:px-6 py-2 bg-white border-b border-slate-200 flex items-center justify-between gap-4 overflow-x-auto shrink-0">
                <div className="flex items-center gap-1">
                  {/* Block / Heading Level Selector */}
                  <label className="sr-only" htmlFor="block-style-select">
                    Text style
                  </label>
                  <select
                    id="block-style-select"
                    value={formatState.block}
                    onChange={(e) => handleBlockChange(e.target.value)}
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
                      execCommand('bold');
                    }}
                    aria-pressed={formatState.bold}
                    title="Bold (Ctrl/Cmd + B)"
                    className={`h-8 w-8 inline-flex items-center justify-center rounded-md transition-colors ${
                      formatState.bold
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
                      execCommand('italic');
                    }}
                    aria-pressed={formatState.italic}
                    title="Italic (Ctrl/Cmd + I)"
                    className={`h-8 w-8 inline-flex items-center justify-center rounded-md transition-colors ${
                      formatState.italic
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
                      execCommand('underline');
                    }}
                    aria-pressed={formatState.underline}
                    title="Underline (Ctrl/Cmd + U)"
                    className={`h-8 w-8 inline-flex items-center justify-center rounded-md transition-colors ${
                      formatState.underline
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
                      execCommand('insertUnorderedList');
                    }}
                    aria-pressed={formatState.unorderedList}
                    title="Bulleted list"
                    className={`h-8 w-8 inline-flex items-center justify-center rounded-md transition-colors ${
                      formatState.unorderedList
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
                      execCommand('insertOrderedList');
                    }}
                    aria-pressed={formatState.orderedList}
                    title="Numbered list"
                    className={`h-8 w-8 inline-flex items-center justify-center rounded-md transition-colors ${
                      formatState.orderedList
                        ? 'bg-blue-50 text-blue-700'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <ListOrdered className="w-4 h-4" />
                  </button>

                  <div className="h-5 w-px bg-slate-200 mx-1" aria-hidden="true" />

                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      execCommand('undo');
                    }}
                    title="Undo"
                    className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                  >
                    <Undo2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      execCommand('redo');
                    }}
                    title="Redo"
                    className="h-8 w-8 inline-flex items-center justify-center rounded-md text-slate-600 hover:bg-slate-100 hover:text-slate-900 transition-colors"
                  >
                    <Redo2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      execCommand('removeFormat');
                    }}
                    title="Clear inline formatting"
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

                {/* Owner Delete Control */}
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
                    Read-only access · Shared by <strong>{activeDoc.ownerName}</strong>. Switch
                    accounts in the sidebar or request editor access to make changes.
                  </span>
                </div>
              </div>
            )}

            {/* Document Canvas */}
            <main className="flex-1 overflow-y-auto px-4 sm:px-8 py-6 sm:py-10 bg-slate-50">
              <div className="max-w-[820px] mx-auto bg-white border border-slate-200 rounded-xl shadow-xs px-6 sm:px-12 py-8 sm:py-12 min-h-[calc(100%-1rem)] flex flex-col">
                {/* Editable Title + Clean Metadata */}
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
                    {activeDoc.shares.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>
                          Shared with{' '}
                          {activeDoc.shares.map((s) => s.name.split(' ')[0]).join(', ')}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                {/* Rich-Text ContentEditable Surface */}
                <div
                  ref={editorRef}
                  contentEditable={canEditActiveDoc}
                  suppressContentEditableWarning
                  onInput={handleEditorInput}
                  onKeyUp={syncFormatState}
                  onMouseUp={syncFormatState}
                  data-placeholder="Start writing your document, or format headings and lists using the toolbar above..."
                  aria-label="Document body"
                  className={`doc-editor font-prose flex-1 focus:outline-none text-slate-800 min-h-[420px] ${
                    !canEditActiveDoc ? 'cursor-default select-text' : ''
                  }`}
                />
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
              {/* Supported Types Notice */}
              <div className="text-xs text-slate-600 leading-relaxed bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5">
                <strong className="text-slate-800">Supported file types:</strong> Plain Text (
                <code className="font-mono-nums">.txt</code>), Markdown (
                <code className="font-mono-nums">.md</code>), and HTML (
                <code className="font-mono-nums">.html</code>) up to 2 MB. Markdown headings, bold,
                italic, and lists are converted into editable rich text.
              </div>

              {/* Dropzone */}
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

              {/* Import Destination */}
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
                <p className="text-xs text-slate-500">
                  Owner: {activeDoc.ownerName} · {activeDoc.ownerEmail}
                </p>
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
              {/* Add Collaborator Form */}
              <form onSubmit={(e) => void handleGrantShare(e)} className="space-y-3">
                <label
                  htmlFor="share-email-input"
                  className="block text-xs font-medium text-slate-700"
                >
                  Grant access to a workspace member
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="share-email-input"
                    type="email"
                    list="workspace-user-emails"
                    value={shareEmail}
                    onChange={(e) => setShareEmail(e.target.value)}
                    placeholder="Enter teammate email..."
                    required
                    className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  />
                  <datalist id="workspace-user-emails">
                    {shareableUsers.map((u) => (
                      <option key={u.id} value={u.email}>
                        {u.name}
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

                {/* Quick-add buttons for teammates not yet added */}
                {shareableUsers.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-slate-500">
                    <span>Available accounts:</span>
                    {shareableUsers.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        onClick={() => setShareEmail(u.email)}
                        className="text-blue-700 hover:underline font-medium"
                      >
                        {u.name}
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

              {/* Collaborators List */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-slate-700">
                  <Users className="w-3.5 h-3.5 text-slate-500" />
                  <span>People with access</span>
                </div>

                <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                  {/* Owner Row */}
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

                  {/* Shared Users */}
                  {activeDoc.shares.length === 0 ? (
                    <div className="px-3.5 py-4 text-xs text-slate-500 text-center">
                      Only you can access this document. Add a teammate above to share it.
                    </div>
                  ) : (
                    activeDoc.shares.map((share) => (
                      <div
                        key={share.userId}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">
                            {share.name}
                          </div>
                          <div className="text-xs text-slate-500 truncate">{share.email}</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <select
                            value={share.role}
                            disabled={shareBusy}
                            onChange={(e) => void handleUpdateShareRole(share.email, e.target.value)}
                            aria-label={`Permission for ${share.name}`}
                            className="px-2 py-1 text-xs border border-slate-200 rounded-md bg-white text-slate-700 focus:outline-none focus:border-blue-500"
                          >
                            <option value="viewer">Viewer</option>
                            <option value="editor">Editor</option>
                          </select>
                          <button
                            type="button"
                            disabled={shareBusy}
                            onClick={() => void handleRevokeShare(share.userId)}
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
                Switch accounts in the sidebar to preview shared access.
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
