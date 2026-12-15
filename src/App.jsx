/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Placeholder from '@tiptap/extension-placeholder';
import {
  Bold,
  Check,
  Copy,
  FilePlus2,
  FileText,
  Italic,
  List,
  ListOrdered,
  Lock,
  LogOut,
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

const ACTIVE_DOC_STORAGE_KEY = 'folio.activeDocId';
const SUPPORTED_EXTENSIONS = ['.txt', '.md', '.html'];
const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
const MAX_TITLE_LENGTH = 200;
const MAX_CONTENT_LENGTH = 200000;
const MAX_SOURCE_FILENAME_LENGTH = 255;
const MAX_COLLABORATORS = 10;

// Inline Supabase Client Configuration (reads VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY)
const rawSupabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '')
  .trim()
  .replace(/^["']+|["']+$/g, '');
const supabaseUrl = rawSupabaseUrl
  .replace(/\/(rest|auth|storage|realtime|functions)\/v1\/?.*$/i, '')
  .replace(/\/+$/, '');
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '')
  .trim()
  .replace(/^["']+|["']+$/g, '');
const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

const supabase = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    })
  : null;

const SUPABASE_SCHEMA_SQL = `-- Run this script in your Supabase project's SQL Editor
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  display_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.documents (
  id uuid primary key default gen_random_uuid(),
  title text not null default 'Untitled Document' check (char_length(title) <= 200),
  content text not null default '<p></p>' check (char_length(content) <= 200000),
  owner_id uuid not null references auth.users (id) on delete cascade,
  owner_name text not null check (char_length(owner_name) <= 120),
  owner_email text not null check (char_length(owner_email) <= 254),
  shared_emails text[] not null default '{}' check (coalesce(array_length(shared_emails, 1), 0) <= 10),
  editor_emails text[] not null default '{}' check (coalesce(array_length(editor_emails, 1), 0) <= 10),
  source_file_name text not null default '' check (char_length(source_file_name) <= 255),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_documents_owner_id on public.documents (owner_id);
create index if not exists idx_documents_shared_emails on public.documents using gin (shared_emails);
create index if not exists idx_documents_updated_at on public.documents (updated_at desc);

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_profiles_updated_at on public.profiles;
create trigger trg_profiles_updated_at
  before update on public.profiles
  for each row execute function public.set_updated_at();

create or replace function public.guard_document_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is not null and auth.uid() is distinct from old.owner_id then
    if new.owner_id is distinct from old.owner_id
       or new.owner_email is distinct from old.owner_email
       or new.owner_name is distinct from old.owner_name
       or new.shared_emails is distinct from old.shared_emails
       or new.editor_emails is distinct from old.editor_emails then
      raise exception 'Only the document owner can change ownership or sharing permissions.';
    end if;
  end if;
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_documents_guard_update on public.documents;
create trigger trg_documents_guard_update
  before update on public.documents
  for each row execute function public.guard_document_update();

alter table public.profiles enable row level security;
alter table public.documents enable row level security;

drop policy if exists "profiles_select_own" on public.profiles;
create policy "profiles_select_own" on public.profiles
  for select to authenticated using (auth.uid() = id);

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated with check (auth.uid() = id);

drop policy if exists "profiles_update_own" on public.profiles;
create policy "profiles_update_own" on public.profiles
  for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);

drop policy if exists "documents_select_owner_or_shared" on public.documents;
create policy "documents_select_owner_or_shared" on public.documents
  for select to authenticated
  using (auth.uid() = owner_id or lower(coalesce(auth.jwt() ->> 'email', '')) = any (shared_emails));

drop policy if exists "documents_insert_owner" on public.documents;
create policy "documents_insert_owner" on public.documents
  for insert to authenticated with check (auth.uid() = owner_id);

drop policy if exists "documents_update_owner_or_editor" on public.documents;
create policy "documents_update_owner_or_editor" on public.documents
  for update to authenticated
  using (
    auth.uid() = owner_id
    or (lower(coalesce(auth.jwt() ->> 'email', '')) = any (shared_emails)
        and lower(coalesce(auth.jwt() ->> 'email', '')) = any (editor_emails))
  )
  with check (
    auth.uid() = owner_id
    or (lower(coalesce(auth.jwt() ->> 'email', '')) = any (shared_emails)
        and lower(coalesce(auth.jwt() ->> 'email', '')) = any (editor_emails))
  );

drop policy if exists "documents_delete_owner" on public.documents;
create policy "documents_delete_owner" on public.documents
  for delete to authenticated using (auth.uid() = owner_id);

do $$
begin
  alter publication supabase_realtime add table public.documents;
exception
  when duplicate_object then null;
  when undefined_object then null;
end $$;`;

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
              The workspace encountered an unexpected error. You can reload to reconnect.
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

function getSupabaseErrorMessage(err, fallback) {
  if (err instanceof Error && err.message) return err.message;
  if (err && typeof err === 'object' && typeof err.message === 'string' && err.message.trim()) {
    return err.message;
  }
  return fallback;
}

function isMissingSchemaError(err) {
  const code = err && typeof err === 'object' ? String(err.code || '') : '';
  const message = getSupabaseErrorMessage(err, '');
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    /schema cache|relation.*does not exist|could not find the table/i.test(message)
  );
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

function getUserDisplayName(user) {
  if (!user) return 'Workspace User';
  const metaName =
    user.user_metadata?.full_name ||
    user.user_metadata?.name ||
    user.user_metadata?.display_name;
  return String(metaName || user.email?.split('@')[0] || 'Workspace User').slice(0, 120);
}

function getUserRoleForDoc(docRecord, user) {
  if (!docRecord || !user) return null;
  if (docRecord.owner_id === user.id) return 'owner';
  const email = (user.email || '').toLowerCase();
  if (!email) return null;
  if (Array.isArray(docRecord.editor_emails) && docRecord.editor_emails.includes(email)) {
    return 'editor';
  }
  if (Array.isArray(docRecord.shared_emails) && docRecord.shared_emails.includes(email)) {
    return 'viewer';
  }
  return null;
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

function convertFileToHtml(fileName, rawContent) {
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
        htmlParts.push(`<blockquote><p>${formatInlineMd(line.slice(2))}</p></blockquote>`);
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
        htmlParts.push(`<li><p>${formatInlineMd(line.replace(/^[-*]\s+/, ''))}</p></li>`);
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
        htmlParts.push(`<li><p>${formatInlineMd(line.replace(/^\d+\.\s+/, ''))}</p></li>`);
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

function normalizeTitle(rawTitle) {
  const cleaned = String(rawTitle || '').trim().slice(0, MAX_TITLE_LENGTH);
  return cleaned || 'Untitled Document';
}

function normalizeContent(rawContent) {
  const sanitized = sanitizeClientHtml(String(rawContent || '<p></p>'));
  return sanitized.slice(0, MAX_CONTENT_LENGTH) || '<p></p>';
}

function SupabaseSetupNotice() {
  const [copied, setCopied] = useState(false);

  const handleCopySql = async () => {
    try {
      await navigator.clipboard.writeText(SUPABASE_SCHEMA_SQL);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
      <header className="h-14 px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-8">
        <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          Folio
        </span>
        <span className="text-xs text-slate-500 hidden sm:inline">
          Collaborative Rich-Text Workspace
        </span>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl p-8 space-y-5">
          <div className="space-y-2">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              Connect your Supabase project
            </h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              Supabase client logic is embedded in <code className="font-mono-nums text-xs bg-slate-100 px-1.5 py-0.5 rounded">src/App.jsx</code>. Complete these steps to enable Supabase Auth, Postgres storage, and sharing.
            </p>
          </div>

          <ol className="space-y-2.5 text-sm text-slate-700 list-decimal pl-5">
            <li>
              Add <code className="font-mono-nums text-xs bg-slate-100 px-1.5 py-0.5 rounded">VITE_SUPABASE_URL</code> and{' '}
              <code className="font-mono-nums text-xs bg-slate-100 px-1.5 py-0.5 rounded">VITE_SUPABASE_ANON_KEY</code> to your{' '}
              <code className="font-mono-nums text-xs bg-slate-100 px-1.5 py-0.5 rounded">.env</code> file (see{' '}
              <code className="font-mono-nums text-xs bg-slate-100 px-1.5 py-0.5 rounded">.env.example</code>).
            </li>
            <li>
              Run the SQL schema below in your Supabase project&apos;s <strong>SQL Editor</strong> to create the{' '}
              <code className="font-mono-nums text-xs bg-slate-100 px-1.5 py-0.5 rounded">profiles</code> and{' '}
              <code className="font-mono-nums text-xs bg-slate-100 px-1.5 py-0.5 rounded">documents</code> tables with Row-Level Security.
            </li>
            <li>Restart the development server and reload this page.</li>
          </ol>

          <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-900">
            <div className="px-3.5 py-2 bg-slate-800 flex items-center justify-between text-xs text-slate-200">
              <span className="font-mono-nums">Supabase SQL Schema (RLS + Realtime)</span>
              <button
                type="button"
                onClick={() => void handleCopySql()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-700 hover:bg-slate-600 rounded text-xs font-medium text-white transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy SQL'}</span>
              </button>
            </div>
            <pre className="p-3.5 text-[11px] leading-relaxed text-slate-200 overflow-x-auto max-h-56 font-mono-nums">
              {SUPABASE_SCHEMA_SQL}
            </pre>
          </div>

          <div className="pt-2 border-t border-slate-100 text-xs text-slate-500">
            Supported file imports: .txt, .md, .html (up to 2 MB) · Rich text powered by TipTap.
          </div>
        </div>
      </main>
    </div>
  );
}

function DocumentWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState(null);
  const [authMode, setAuthMode] = useState('signin');
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authName, setAuthName] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState(null);
  const [authNotice, setAuthNotice] = useState(null);

  const [documents, setDocuments] = useState([]);
  const [loadingDocs, setLoadingDocs] = useState(false);
  const [activeDocId, setActiveDocId] = useState(() => {
    return localStorage.getItem(ACTIVE_DOC_STORAGE_KEY);
  });

  const [errorBanner, setErrorBanner] = useState(null);
  const [schemaMissing, setSchemaMissing] = useState(false);
  const [copiedSql, setCopiedSql] = useState(false);
  const [filter, setFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);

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

  useEffect(() => {
    isDirtyRef.current = isDirty;
  }, [isDirty]);

  const syncUserProfile = useCallback(async (supaUser) => {
    if (!supabase || !supaUser) return;
    const displayName = getUserDisplayName(supaUser);
    const email = (supaUser.email || '').toLowerCase().slice(0, 254);
    const { error } = await supabase.from('profiles').upsert(
      {
        id: supaUser.id,
        email,
        display_name: displayName,
      },
      { onConflict: 'id' },
    );
    if (error) {
      console.error('Supabase profile sync warning:', error.message);
    }
  }, []);

  // Supabase Auth Session + Listener
  useEffect(() => {
    if (!supabase) {
      setAuthReady(true);
      return;
    }

    let mounted = true;

    supabase.auth
      .getSession()
      .then(({ data, error }) => {
        if (!mounted) return;
        if (error) {
          setAuthError(error.message);
        }
        const sessionUser = data?.session?.user ?? null;
        setUser(sessionUser);
        setAuthReady(true);
        if (sessionUser) {
          void syncUserProfile(sessionUser);
        }
      })
      .catch((err) => {
        if (!mounted) return;
        setAuthError(err instanceof Error ? err.message : 'Unable to restore session.');
        setAuthReady(true);
      });

    const { data: authListener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!mounted) return;
      const nextUser = session?.user ?? null;
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setDocuments([]);
        loadedDocIdRef.current = null;
        return;
      }
      void syncUserProfile(nextUser);
    });

    return () => {
      mounted = false;
      authListener?.subscription?.unsubscribe();
    };
  }, [syncUserProfile]);

  const fetchDocuments = useCallback(
    async ({ silent = false } = {}) => {
      if (!supabase || !user) return;
      if (!silent) {
        setLoadingDocs(true);
      }
      try {
        const { data, error } = await supabase
          .from('documents')
          .select('*')
          .order('updated_at', { ascending: false })
          .limit(100);

        if (error) {
          throw error;
        }
        setSchemaMissing(false);
        setDocuments(Array.isArray(data) ? data : []);
      } catch (err) {
        if (isMissingSchemaError(err)) {
          setSchemaMissing(true);
          setErrorBanner(null);
        } else {
          setErrorBanner(
            getSupabaseErrorMessage(
              err,
              'Unable to load documents. Verify your Supabase tables and RLS policies.',
            ),
          );
        }
      } finally {
        if (!silent) {
          setLoadingDocs(false);
        }
      }
    },
    [user],
  );

  // Fetch documents and subscribe to Supabase Realtime changes
  useEffect(() => {
    if (!supabase || !authReady || !user) return;
    void fetchDocuments();

    const channel = supabase
      .channel(`folio-docs-${user.id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'documents' },
        () => {
          void fetchDocuments({ silent: true });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [authReady, user, fetchDocuments]);

  // Keep activeDocId pointing to a valid document
  useEffect(() => {
    if (!user) return;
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
  }, [documents, user]);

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
    return getUserRoleForDoc(activeDoc, user);
  }, [activeDoc, user]);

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

  // Update TipTap editable permission dynamically
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(canEditActiveDoc);
  }, [editor, canEditActiveDoc]);

  // Sync TipTap content when switching documents or receiving remote updates while clean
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
      !isDirtyRef.current &&
      (activeDoc.content || '<p></p>') !== lastAppliedContentRef.current;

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
      if (!supabase || !user) return;
      setSaveState('saving');
      setErrorBanner(null);
      try {
        const cleanTitle = normalizeTitle(titleToSave);
        const cleanContent = normalizeContent(contentToSave);
        const { data, error } = await supabase
          .from('documents')
          .update({
            title: cleanTitle,
            content: cleanContent,
          })
          .eq('id', docId)
          .select()
          .single();

        if (error) {
          throw error;
        }
        if (data) {
          setDocuments((prev) =>
            prev
              .map((item) => (item.id === docId ? data : item))
              .sort(
                (a, b) =>
                  getMillisFromTimestamp(b.updated_at) - getMillisFromTimestamp(a.updated_at),
              ),
          );
        }
        setIsDirty(false);
        setSaveState('saved');
      } catch (error) {
        setSaveState('error');
        setErrorBanner(getSupabaseErrorMessage(error, 'Unable to save document.'));
      }
    },
    [user],
  );

  // Debounced autosave (>= 1.2s)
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

  const handleEmailAuthSubmit = async (e) => {
    e.preventDefault();
    if (!supabase) return;
    setSigningIn(true);
    setAuthError(null);
    setAuthNotice(null);

    try {
      if (authMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: authEmail.trim(),
          password: authPassword,
          options: {
            data: {
              full_name: authName.trim() || authEmail.trim().split('@')[0],
            },
          },
        });
        if (error) throw error;
        if (!data.session) {
          setAuthNotice(
            'Account created. Please check your inbox to confirm your email address, then sign in.',
          );
          setAuthMode('signin');
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: authEmail.trim(),
          password: authPassword,
        });
        if (error) throw error;
      }
    } catch (err) {
      setAuthError(getSupabaseErrorMessage(err, 'Authentication failed.'));
    } finally {
      setSigningIn(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (!supabase) return;
    setSigningIn(true);
    setAuthError(null);
    setAuthNotice(null);
    try {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin,
        },
      });
      if (error) throw error;
    } catch (err) {
      setAuthError(getSupabaseErrorMessage(err, 'Google sign-in failed.'));
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    if (!supabase) return;
    if (isDirty && activeDoc && canEditActiveDoc) {
      await persistDocument(activeDoc.id, draftTitle, draftContent);
    }
    await supabase.auth.signOut();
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

  const createDocumentInSupabase = async ({ title, content, sourceFileName }) => {
    if (!supabase || !user) return null;
    const ownerName = getUserDisplayName(user);
    const ownerEmail = (user.email || '').toLowerCase().slice(0, 254);

    const { data, error } = await supabase
      .from('documents')
      .insert({
        title: normalizeTitle(title),
        content: normalizeContent(content),
        owner_id: user.id,
        owner_name: ownerName,
        owner_email: ownerEmail,
        shared_emails: [],
        editor_emails: [],
        source_file_name: String(sourceFileName || '').slice(0, MAX_SOURCE_FILENAME_LENGTH),
      })
      .select()
      .single();

    if (error) {
      throw error;
    }
    if (data) {
      setDocuments((prev) => [data, ...prev.filter((item) => item.id !== data.id)]);
    }
    return data?.id || null;
  };

  const handleCreateDocument = async (sample = false) => {
    if (!user) return;
    if (isDirty && activeDoc && canEditActiveDoc) {
      await persistDocument(activeDoc.id, draftTitle, draftContent);
    }
    setErrorBanner(null);

    const sampleContent =
      '<h1>Project Architecture & Release Notes</h1>' +
      '<p>Use this workspace to draft structured notes with <strong>TipTap</strong> rich-text formatting and <u>Supabase</u> PostgreSQL persistence.</p>' +
      '<h2>Key Capabilities</h2>' +
      '<ul><li><strong>Rich Formatting:</strong> Headings, bold, italic, underline, quotes, and lists.</li><li><strong>File Import:</strong> Convert <em>.txt</em>, <em>.md</em>, or <em>.html</em> files into editable documents.</li><li><strong>Sharing:</strong> Grant Viewer or Editor access to teammates by email.</li></ul>';

    try {
      const newId = await createDocumentInSupabase({
        title: sample ? 'Project Architecture & Release Notes' : 'Untitled Document',
        content: sample ? sampleContent : '<p></p>',
        sourceFileName: '',
      });
      if (newId) {
        loadedDocIdRef.current = null;
        setActiveDocId(newId);
        setFilter('all');
        setMobileSidebarOpen(false);
        window.setTimeout(() => {
          editor?.commands.focus('end');
        }, 60);
      }
    } catch (err) {
      if (isMissingSchemaError(err)) {
        setSchemaMissing(true);
      } else {
        setErrorBanner(getSupabaseErrorMessage(err, 'Unable to create document.'));
      }
    }
  };

  const handleDeleteDocument = async (docId) => {
    if (!supabase || !user) return;
    setErrorBanner(null);
    try {
      const { error } = await supabase.from('documents').delete().eq('id', docId);
      if (error) throw error;
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      if (activeDocId === docId) {
        loadedDocIdRef.current = null;
        setActiveDocId(null);
      }
      setConfirmDeleteId(null);
    } catch (error) {
      setErrorBanner(getSupabaseErrorMessage(error, 'Unable to delete document.'));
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
    if (!supabase || !selectedFile || !user) return;

    setUploading(true);
    setUploadError(null);
    try {
      const rawContent = await selectedFile.text();
      const convertedHtml = normalizeContent(convertFileToHtml(selectedFile.name, rawContent));
      const effectiveMode =
        uploadMode !== 'create' && activeDoc && canEditActiveDoc ? uploadMode : 'create';
      const sourceFileName = selectedFile.name.slice(0, MAX_SOURCE_FILENAME_LENGTH);

      if (effectiveMode === 'append' || effectiveMode === 'replace') {
        const nextContent = normalizeContent(
          effectiveMode === 'replace'
            ? convertedHtml
            : `${editor ? editor.getHTML() : draftContent}${convertedHtml}`,
        );
        const { data, error } = await supabase
          .from('documents')
          .update({
            content: nextContent,
            source_file_name: sourceFileName,
          })
          .eq('id', activeDoc.id)
          .select()
          .single();

        if (error) throw error;
        if (data) {
          setDocuments((prev) => prev.map((d) => (d.id === activeDoc.id ? data : d)));
        }
        lastAppliedContentRef.current = nextContent;
        setDraftContent(nextContent);
        setIsDirty(false);
        setSaveState('saved');
        editor?.commands.setContent(nextContent, { emitUpdate: false });
      } else {
        const dotIndex = selectedFile.name.lastIndexOf('.');
        const rawBase = dotIndex >= 0 ? selectedFile.name.slice(0, dotIndex) : selectedFile.name;
        const baseTitle = rawBase.replace(/[-_]+/g, ' ').trim();
        const newId = await createDocumentInSupabase({
          title: baseTitle || 'Imported Document',
          content: convertedHtml,
          sourceFileName,
        });
        if (newId) {
          loadedDocIdRef.current = null;
          setActiveDocId(newId);
        }
      }

      setUploadOpen(false);
      setSelectedFile(null);
      setUploadMode('create');
      setMobileSidebarOpen(false);
    } catch (err) {
      setUploadError(getSupabaseErrorMessage(err, 'Unable to import file.'));
    } finally {
      setUploading(false);
    }
  };

  // Sharing handlers (Postgres arrays with RLS)
  const activeCollaborators = useMemo(() => {
    if (!activeDoc) return [];
    const shared = Array.isArray(activeDoc.shared_emails) ? activeDoc.shared_emails : [];
    const editors = new Set(Array.isArray(activeDoc.editor_emails) ? activeDoc.editor_emails : []);
    return shared.map((email) => ({
      email,
      role: editors.has(email) ? 'editor' : 'viewer',
    }));
  }, [activeDoc]);

  const updateSharingLists = async (nextSharedEmails, nextEditorEmails) => {
    if (!supabase || !activeDoc || !user) return;
    const { data, error } = await supabase
      .from('documents')
      .update({
        shared_emails: nextSharedEmails.slice(0, MAX_COLLABORATORS),
        editor_emails: nextEditorEmails.slice(0, MAX_COLLABORATORS),
      })
      .eq('id', activeDoc.id)
      .select()
      .single();

    if (error) throw error;
    if (data) {
      setDocuments((prev) => prev.map((d) => (d.id === activeDoc.id ? data : d)));
    }
  };

  const handleGrantShare = async (e) => {
    e.preventDefault();
    if (!activeDoc || !user || !shareEmail.trim()) return;
    const normalizedEmail = shareEmail.trim().toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setShareError('Please enter a valid email address.');
      return;
    }
    if (user.email && normalizedEmail === user.email.toLowerCase()) {
      setShareError('You already own this document.');
      return;
    }

    const currentShared = Array.isArray(activeDoc.shared_emails) ? activeDoc.shared_emails : [];
    const currentEditors = Array.isArray(activeDoc.editor_emails) ? activeDoc.editor_emails : [];

    if (!currentShared.includes(normalizedEmail) && currentShared.length >= MAX_COLLABORATORS) {
      setShareError(`You can share a document with up to ${MAX_COLLABORATORS} collaborators.`);
      return;
    }

    setShareBusy(true);
    setShareError(null);
    try {
      const nextShared = currentShared.includes(normalizedEmail)
        ? currentShared
        : [...currentShared, normalizedEmail];
      const nextEditors =
        shareRole === 'editor'
          ? currentEditors.includes(normalizedEmail)
            ? currentEditors
            : [...currentEditors, normalizedEmail]
          : currentEditors.filter((em) => em !== normalizedEmail);

      await updateSharingLists(nextShared, nextEditors);
      setShareEmail('');
    } catch (err) {
      setShareError(getSupabaseErrorMessage(err, 'Failed to update sharing.'));
    } finally {
      setShareBusy(false);
    }
  };

  const handleUpdateShareRole = async (targetEmail, nextRole) => {
    if (!activeDoc || !user) return;
    setShareBusy(true);
    setShareError(null);
    try {
      const currentShared = Array.isArray(activeDoc.shared_emails) ? activeDoc.shared_emails : [];
      const currentEditors = Array.isArray(activeDoc.editor_emails) ? activeDoc.editor_emails : [];
      const nextEditors =
        nextRole === 'editor'
          ? currentEditors.includes(targetEmail)
            ? currentEditors
            : [...currentEditors, targetEmail]
          : currentEditors.filter((em) => em !== targetEmail);

      await updateSharingLists(currentShared, nextEditors);
    } catch (err) {
      setShareError(getSupabaseErrorMessage(err, 'Failed to update permission.'));
    } finally {
      setShareBusy(false);
    }
  };

  const handleRevokeShare = async (targetEmail) => {
    if (!activeDoc || !user) return;
    setShareBusy(true);
    setShareError(null);
    try {
      const currentShared = Array.isArray(activeDoc.shared_emails) ? activeDoc.shared_emails : [];
      const currentEditors = Array.isArray(activeDoc.editor_emails) ? activeDoc.editor_emails : [];
      const nextShared = currentShared.filter((em) => em !== targetEmail);
      const nextEditors = currentEditors.filter((em) => em !== targetEmail);
      await updateSharingLists(nextShared, nextEditors);
    } catch (err) {
      setShareError(getSupabaseErrorMessage(err, 'Failed to revoke access.'));
    } finally {
      setShareBusy(false);
    }
  };

  const filteredDocuments = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return documents.filter((d) => {
      const isOwned = user && d.owner_id === user.id;
      if (filter === 'owned' && !isOwned) return false;
      if (filter === 'shared' && isOwned) return false;
      if (!q) return true;
      const stats = getPlainTextStats(d.content);
      return (
        (d.title || '').toLowerCase().includes(q) ||
        (d.owner_name || '').toLowerCase().includes(q) ||
        stats.preview.toLowerCase().includes(q)
      );
    });
  }, [documents, user, filter, searchQuery]);

  const counts = useMemo(() => {
    const owned = user ? documents.filter((d) => d.owner_id === user.id).length : 0;
    const shared = documents.length - owned;
    return { all: documents.length, owned, shared };
  }, [documents, user]);

  if (!isSupabaseConfigured) {
    return <SupabaseSetupNotice />;
  }

  // Auth loading state
  if (!authReady) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-6">
        <div className="w-64 space-y-3 animate-pulse">
          <div className="h-5 w-24 bg-slate-200 rounded mx-auto" />
          <div className="h-3 w-48 bg-slate-200 rounded mx-auto" />
        </div>
      </div>
    );
  }

  // Unauthenticated sign-in gate
  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
        <header className="h-14 px-6 bg-white border-b border-slate-200 flex items-center justify-between gap-8">
          <span className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            Folio
          </span>
          <span className="text-xs text-slate-500 hidden sm:inline">
            Collaborative Rich-Text Workspace
          </span>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-8 space-y-6">
            <div className="space-y-2">
              <h1 className="text-2xl font-bold tracking-tight text-slate-900">
                {authMode === 'signup' ? 'Create your Folio account' : 'Sign in to your workspace'}
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed">
                Draft structured documents with TipTap, import Markdown or text files, and share
                live documents with Viewer or Editor permissions.
              </p>
            </div>

            {authNotice && (
              <div className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5">
                {authNotice}
              </div>
            )}

            {authError && (
              <div className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5">
                {authError}
              </div>
            )}

            <form onSubmit={(e) => void handleEmailAuthSubmit(e)} className="space-y-3.5">
              {authMode === 'signup' && (
                <div className="space-y-1">
                  <label htmlFor="auth-name" className="block text-xs font-medium text-slate-700">
                    Full name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    value={authName}
                    onChange={(e) => setAuthName(e.target.value)}
                    placeholder="Rita Kharel"
                    className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  />
                </div>
              )}

              <div className="space-y-1">
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-700">
                  Email address
                </label>
                <input
                  id="auth-email"
                  type="email"
                  value={authEmail}
                  onChange={(e) => setAuthEmail(e.target.value)}
                  placeholder="you@example.com"
                  required
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="auth-password" className="block text-xs font-medium text-slate-700">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  value={authPassword}
                  onChange={(e) => setAuthPassword(e.target.value)}
                  placeholder="••••••••"
                  minLength={6}
                  required
                  className="w-full px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>

              <button
                type="submit"
                disabled={signingIn}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-60 rounded-lg transition-colors"
              >
                <span>
                  {signingIn
                    ? 'Please wait...'
                    : authMode === 'signup'
                    ? 'Create account'
                    : 'Sign in'}
                </span>
              </button>
            </form>

            <div className="relative flex items-center">
              <div className="flex-grow border-t border-slate-200" />
              <span className="shrink mx-3 text-xs text-slate-400">or</span>
              <div className="flex-grow border-t border-slate-200" />
            </div>

            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              disabled={signingIn}
              className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 hover:border-slate-300 disabled:opacity-60 rounded-lg transition-colors"
            >
              <span>Continue with Google</span>
            </button>

            <div className="text-center text-xs text-slate-600">
              {authMode === 'signin' ? (
                <>
                  Need an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError(null);
                      setAuthNotice(null);
                      setAuthMode('signup');
                    }}
                    className="font-medium text-blue-600 hover:text-blue-700"
                  >
                    Create one
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setAuthError(null);
                      setAuthNotice(null);
                      setAuthMode('signin');
                    }}
                    className="font-medium text-blue-600 hover:text-blue-700"
                  >
                    Sign in
                  </button>
                </>
              )}
            </div>

            <div className="pt-4 border-t border-slate-100 text-xs text-slate-500 space-y-1">
              <p>Supported file imports: .txt, .md, .html (up to 2 MB).</p>
              <p>Documents and collaborator access sync directly to Supabase Postgres.</p>
            </div>
          </div>
        </main>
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
                    ? 'Documents shared with your email will appear here automatically.'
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
              const role = getUserRoleForDoc(d, user);
              const isOwned = role === 'owner';
              const shareCount = Array.isArray(d.shared_emails) ? d.shared_emails.length : 0;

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
                        : `Shared by ${(d.owner_name || 'Owner').split(' ')[0]} · ${
                            role === 'editor' ? 'Can edit' : 'View only'
                          }`}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-nums shrink-0">
                      {formatRelativeTime(d.updated_at)}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Authenticated User Footer */}
        <div className="p-3 border-t border-slate-200 bg-slate-50/80 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <div className="text-sm font-semibold text-slate-900 truncate">
              {getUserDisplayName(user)}
            </div>
            <div className="text-xs text-slate-500 truncate">{user.email}</div>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            title="Sign out"
            aria-label="Sign out"
            className="p-2 text-slate-500 hover:text-slate-900 hover:bg-white border border-transparent hover:border-slate-200 rounded-lg transition-colors shrink-0"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {/* Main Editor Workspace */}
      <div className="flex-1 flex flex-col min-w-0 h-full">
        {/* Workspace Top Bar (3-zone layout) */}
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
                  : `Shared by ${activeDoc.owner_name} · ${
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
                  : `Updated ${formatRelativeTime(activeDoc.updated_at)}`}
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

        {schemaMissing ? (
          <main className="flex-1 overflow-y-auto flex items-center justify-center p-6">
            <div className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-5">
              <div className="space-y-1.5">
                <h1 className="text-xl font-bold text-slate-900">
                  Create your Supabase tables
                </h1>
                <p className="text-sm text-slate-600 leading-relaxed">
                  You are signed in, but the <code className="font-mono-nums text-xs bg-slate-100 px-1.5 py-0.5 rounded">documents</code> table does not exist in your Supabase project yet. Copy and run this SQL in your Supabase <strong>SQL Editor</strong>, then click Retry.
                </p>
              </div>

              <div className="border border-slate-200 rounded-lg overflow-hidden bg-slate-900">
                <div className="px-3.5 py-2 bg-slate-800 flex items-center justify-between text-xs text-slate-200">
                  <span className="font-mono-nums">Supabase SQL Schema (RLS + Realtime)</span>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(SUPABASE_SCHEMA_SQL);
                        setCopiedSql(true);
                        window.setTimeout(() => setCopiedSql(false), 2000);
                      } catch {
                        setCopiedSql(false);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-slate-700 hover:bg-slate-600 rounded text-xs font-medium text-white transition-colors"
                  >
                    {copiedSql ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedSql ? 'Copied' : 'Copy SQL'}</span>
                  </button>
                </div>
                <pre className="p-3.5 text-[11px] leading-relaxed text-slate-200 overflow-x-auto max-h-60 font-mono-nums">
                  {SUPABASE_SCHEMA_SQL}
                </pre>
              </div>

              <div className="flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => void fetchDocuments()}
                  className="px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
                >
                  Retry loading documents
                </button>
              </div>
            </div>
          </main>
        ) : !activeDoc ? (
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
                    Read-only access · Shared by <strong>{activeDoc.owner_name}</strong>. Request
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
                    <span>Owner: {activeDoc.owner_name}</span>
                    {activeDoc.source_file_name && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Imported from {activeDoc.source_file_name}</span>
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
                <p className="text-xs text-slate-500">Owner: {activeDoc.owner_name}</p>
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
                  Grant access by email (up to {MAX_COLLABORATORS} collaborators)
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="share-email-input"
                    type="email"
                    value={shareEmail}
                    onChange={(e) => setShareEmail(e.target.value)}
                    placeholder="colleague@example.com"
                    required
                    className="flex-1 px-3 py-2 text-sm border border-slate-200 rounded-lg focus:outline-none focus:border-blue-500"
                  />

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
                        {activeDoc.owner_name}
                      </div>
                      <div className="text-xs text-slate-500 truncate">{user.email}</div>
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
                        key={collab.email}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-slate-900 truncate">
                            {collab.email}
                          </div>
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
                            onClick={() => void handleRevokeShare(collab.email)}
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
                Collaborators sign in with their email to access shared documents.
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
